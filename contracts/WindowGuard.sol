// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.29;

import { AbstractReactive } from "./lib/reactive/base/AbstractReactive.sol";
import { IReactive } from "./lib/reactive/interfaces/IReactive.sol";
import { ISystemContract } from "./lib/reactive/interfaces/ISystemContract.sol";

/**
 * @title WindowGuard
 * @notice 带「够不到就别开枪」判定的 Reactive 合约。
 *
 * 动机（来自 74.5 小时离线测量）：
 *   扣完手续费与滑点后仍为正边际的窗口，82%+ 在同一个块内就闭合；
 *   活过 1 个块只有 12%，活过 2 个块只剩 4%。
 *   而一次跨链回调最快也要一整个目标区块。所以「看到就开枪」等于
 *   96% 的子弹打在已经消失的窗口上。
 *
 * 判定逻辑（两段式）：
 *   1. 候选期：净价差越过 minGapBps（成本地板）→ 只记账，不发回调；
 *   2. 确认期：同一个缺口又活过 confirmBlocks 个源块 → 才发回调。
 *   若中途缺口掉回地板以下 → 候选作废（CandidateExpired）。
 *
 * 于是链上自带一条漏斗：candidates → confirmed → fired，
 * 省下的每一次执行都是真金白银的 gas。
 */
contract WindowGuard is AbstractReactive {
    struct Pool {
        address addr;
        uint256 r0;
        uint256 r1;
        bool seen;
    }

    uint256 public immutable originChainId;
    uint256 public immutable destChainId;
    address public immutable author;
    address public recorder;
    uint256 public immutable syncTopic0;

    Pool public poolA;
    Pool public poolB;

    /// @notice 成本地板（bps）：两池费率差就是套利成本，低于它根本不算机会。
    uint256 public minGapBps;
    /// @notice 需要活过多少个源块才确认（≈一次跨链往返的目标区块数）。
    uint256 public confirmBlocks;

    struct Candidate {
        bool active;
        uint256 startBlock;
        uint256 peakGapBps;
        uint256 lastSeenBlock;
    }
    Candidate public candidate;

    uint256 public lastFireBlock;
    uint64 public constant CALLBACK_GAS = 400_000;

    // 漏斗计数
    uint256 public candidateCount;
    uint256 public expiredCount;
    uint256 public firedCount;

    event Subscribed(uint256 indexed chainId, address indexed pool);
    event CandidateOpened(uint256 indexed originBlock, uint256 indexed gapBps);
    event CandidatePersisting(uint256 indexed originBlock, uint256 indexed ageBlocks, uint256 gapBps);
    event CandidateExpired(uint256 indexed originBlock, uint256 indexed survivedBlocks, uint256 peakGapBps);
    event Fired(uint256 indexed originBlock, uint256 indexed gapBps, uint256 ageBlocks);
    event CallbackRequested(uint256 indexed originBlock, uint256 gasLimit);

    constructor(
        uint256 originChainId_,
        uint256 destChainId_,
        address poolA_,
        address poolB_,
        uint256 syncTopic0_,
        address recorder_,
        uint256 minGapBps_,
        uint256 confirmBlocks_
    ) payable {
        originChainId = originChainId_;
        destChainId = destChainId_;
        syncTopic0 = syncTopic0_;
        recorder = recorder_;
        minGapBps = minGapBps_;
        confirmBlocks = confirmBlocks_ == 0 ? 1 : confirmBlocks_;
        author = msg.sender;
        poolA.addr = poolA_;
        poolB.addr = poolB_;

        _subscribe(poolA_);
        _subscribe(poolB_);
    }

    function setRecorder(address recorder_) external {
        require(msg.sender == author, "not author");
        recorder = recorder_;
    }

    function setParams(uint256 minGapBps_, uint256 confirmBlocks_) external {
        require(msg.sender == author, "not author");
        minGapBps = minGapBps_;
        confirmBlocks = confirmBlocks_ == 0 ? 1 : confirmBlocks_;
    }

    function _subscribe(address pool_) internal {
        SYSTEM.subscribe(originChainId, pool_, syncTopic0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        emit Subscribed(originChainId, pool_);
    }

    function _unsubscribe(address pool_) internal {
        SYSTEM.unsubscribe(originChainId, pool_, syncTopic0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
    }

    function setActive(bool active_) external {
        require(msg.sender == author, "not author");
        if (active_) {
            _subscribe(poolA.addr);
            _subscribe(poolB.addr);
        } else {
            _unsubscribe(poolA.addr);
            _unsubscribe(poolB.addr);
        }
    }

    function _gapBps() internal view returns (uint256) {
        uint256 priceA = (poolA.r1 * 1e18) / poolA.r0;
        uint256 priceB = (poolB.r1 * 1e18) / poolB.r0;
        if (priceA == 0 || priceB == 0) return 0;
        return priceA > priceB ? ((priceA - priceB) * 10_000) / priceB : ((priceB - priceA) * 10_000) / priceA;
    }

    /// @inheritdoc IReactive
    function react(LogRecord memory log_) external onlySystem {
        if (log_.topic0 != syncTopic0 || log_.chainId != originChainId) return;
        if (log_.opCode != 1) return;

        (uint256 r0, uint256 r1) = abi.decode(log_.data, (uint256, uint256));
        if (r0 == 0 || r1 == 0) return;

        if (log_.contractAddress == poolA.addr) {
            poolA.r0 = r0;
            poolA.r1 = r1;
            poolA.seen = true;
        } else if (log_.contractAddress == poolB.addr) {
            poolB.r0 = r0;
            poolB.r1 = r1;
            poolB.seen = true;
        } else {
            return;
        }
        if (!poolA.seen || !poolB.seen) return;

        uint256 gapBps = _gapBps();

        // —— 判定段 ——
        if (gapBps < minGapBps) {
            // 缺口回落到成本地板以下：已开的候选作废（这正是 96% 的命运）
            if (candidate.active) {
                emit CandidateExpired(
                    candidate.startBlock,
                    log_.blockNumber - candidate.startBlock,
                    candidate.peakGapBps
                );
                expiredCount += 1;
                candidate.active = false;
            }
            return;
        }

        if (!candidate.active) {
            candidate = Candidate({
                active: true,
                startBlock: log_.blockNumber,
                peakGapBps: gapBps,
                lastSeenBlock: log_.blockNumber
            });
            candidateCount += 1;
            emit CandidateOpened(log_.blockNumber, gapBps);
            return;
        }

        // 候选还活着：更新峰值与最后可见块
        if (gapBps > candidate.peakGapBps) candidate.peakGapBps = gapBps;
        candidate.lastSeenBlock = log_.blockNumber;

        uint256 ageBlocks = log_.blockNumber - candidate.startBlock;
        if (ageBlocks < confirmBlocks) {
            emit CandidatePersisting(log_.blockNumber, ageBlocks, gapBps);
            return;
        }

        // 活过了确认窗口 → 这才是"吃得到"的机会，开火
        if (log_.blockNumber == lastFireBlock) return;
        lastFireBlock = log_.blockNumber;
        firedCount += 1;

        emit Fired(log_.blockNumber, gapBps, ageBlocks);

        bytes memory payload = abi.encodeWithSignature(
            "record(address,uint256,uint256,uint256,uint256)",
            address(0),
            candidate.startBlock, // 用候选起点：这才是机会出现的时刻
            log_.txHash,
            block.timestamp,
            candidate.peakGapBps
        );

        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: destChainId,
                recipient: recorder,
                gasLimit: CALLBACK_GAS,
                payload: payload
            })
        );
        emit CallbackRequested(candidate.startBlock, CALLBACK_GAS);

        candidate.active = false;
    }
}
