// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.29;

import { AbstractReactive } from "./lib/reactive/base/AbstractReactive.sol";
import { IReactive } from "./lib/reactive/interfaces/IReactive.sol";
import { ISystemContract } from "./lib/reactive/interfaces/ISystemContract.sol";

/**
 * @title WindowWatcher
 * @notice 订阅两条池子的 Sync(储备) 事件，在链上算价差；超过阈值就把一次「窗口」连同时间戳
 *         通过回调发到目标链的记录合约。这是「窗口」项目的执行层：
 *         —— 不是在外面看着，而是由 Reactive 自己在事件到达时动手。
 *
 * 延迟埋点：
 *   - log_.blockNumber / log_.txHash 给出「源事件」的块与交易（origin）
 *   - block.timestamp 是 Reactive 处理这一拍的链上时间（reactive）
 *   - 目标链记录合约的 block.timestamp 是回调落地的时刻（callback）
 *   三段拼起来就是整条环路的延迟，不需要链下猜测。
 */
contract WindowWatcher is AbstractReactive {
    struct Pool {
        address addr;
        uint256 r0; // token0 储备
        uint256 r1; // token1 储备
        bool seen;
    }

    uint256 public immutable originChainId;
    uint256 public immutable destChainId;
    address public immutable author;
    /// @notice 目标链记录合约；部署顺序不受限，作者可回填（两边互相引用）。
    address public recorder;
    uint256 public immutable syncTopic0;

    Pool public poolA;
    Pool public poolB;

    /// @notice 开窗阈值（bps）。两个池子的 price = r1/r0，比较相对差。
    uint256 public thresholdBps;
    /// @notice 同一源块内不重复触发（避免一次事件风暴发出上百个回调）。
    uint256 public lastFireBlock;
    uint64 public constant CALLBACK_GAS = 400_000;

    uint256 public windowCount;

    event Subscribed(uint256 indexed chainId, address indexed pool);
    event WindowOpened(
        uint256 indexed originBlock,
        uint256 indexed gapBps,
        uint256 originTx,
        uint256 reactiveTs,
        uint256 priceA,
        uint256 priceB
    );
    event CallbackRequested(uint256 indexed originBlock, uint256 gasLimit);

    constructor(
        uint256 originChainId_,
        uint256 destChainId_,
        address poolA_,
        address poolB_,
        uint256 syncTopic0_,
        address recorder_,
        uint256 thresholdBps_
    ) payable {
        originChainId = originChainId_;
        destChainId = destChainId_;
        syncTopic0 = syncTopic0_;
        recorder = recorder_;
        thresholdBps = thresholdBps_;
        author = msg.sender;
        poolA.addr = poolA_;
        poolB.addr = poolB_;

        _subscribe(poolA_);
        _subscribe(poolB_);
    }

    /// @notice 部署顺序不受限：Reactive 合约先发、记录合约后发时，用这里回填。
    function setRecorder(address recorder_) external {
        require(msg.sender == author, "not author");
        recorder = recorder_;
    }

    function _subscribe(address pool_) internal {
        SYSTEM.subscribe(originChainId, pool_, syncTopic0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        emit Subscribed(originChainId, pool_);
    }

    function _unsubscribe(address pool_) internal {
        SYSTEM.unsubscribe(originChainId, pool_, syncTopic0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
    }

    /// @notice 调整阈值（同时把订阅重挂一遍，方便演示时改参数）。
    function setThreshold(uint256 thresholdBps_) external {
        thresholdBps = thresholdBps_;
    }

    /// @notice 停止/恢复订阅，便于演示结束。
    function setActive(bool active_) external {
        if (active_) {
            _subscribe(poolA.addr);
            _subscribe(poolB.addr);
        } else {
            _unsubscribe(poolA.addr);
            _unsubscribe(poolB.addr);
        }
    }

    /// @inheritdoc IReactive
    function react(LogRecord memory log_) external onlySystem {
        // 只认我们的 Sync 事件，其余一律安静放过（revert 会被计费且没有收益）
        if (log_.topic0 != syncTopic0 || log_.chainId != originChainId) return;
        if (log_.opCode != 1) return; // Sync(uint256,uint256) 无 indexed 参数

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

        uint256 priceA = (poolA.r1 * 1e18) / poolA.r0;
        uint256 priceB = (poolB.r1 * 1e18) / poolB.r0;
        if (priceA == 0 || priceB == 0) return;

        uint256 gapBps = priceA > priceB
            ? ((priceA - priceB) * 10_000) / priceB
            : ((priceB - priceA) * 10_000) / priceA;

        if (gapBps < thresholdBps) return;
        if (log_.blockNumber == lastFireBlock) return; // 同块去重

        lastFireBlock = log_.blockNumber;
        windowCount += 1;

        emit WindowOpened(log_.blockNumber, gapBps, log_.txHash, block.timestamp, priceA, priceB);

        // 回调：把这次窗口的三个时间戳带到目标链，由记录合约落地
        bytes memory payload = abi.encodeWithSignature(
            "record(address,uint256,uint256,uint256,uint256)",
            address(0), // 回调代理会把本合约地址注入到第一个 address 参数
            log_.blockNumber,
            log_.txHash,
            block.timestamp,
            gapBps
        );

        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: destChainId,
                recipient: recorder,
                gasLimit: CALLBACK_GAS,
                payload: payload
            })
        );
        emit CallbackRequested(log_.blockNumber, CALLBACK_GAS);
    }
}
