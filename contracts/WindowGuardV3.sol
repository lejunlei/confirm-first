// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.29;

import { AbstractReactive } from "./lib/reactive/base/AbstractReactive.sol";
import { IReactive } from "./lib/reactive/interfaces/IReactive.sol";
import { ISystemContract } from "./lib/reactive/interfaces/ISystemContract.sol";
import { IPayer } from "./lib/reactive/interfaces/IPayer.sol";

/// @dev 系统合约里「充值储备 / 查储备 / 查欠费」的最小接口（官方 ISystemContract 没声明这几个）
interface ILedger {
    function depositTo(address recipient_) external payable;

    function reserves(address contract_) external view returns (uint256);

    function debt(address contract_) external view returns (uint256);
}

/**
 * @title WindowGuardV3
 * @notice 「稳一手」的 V3 版：直接盯**真实的 Uniswap V3 池**。
 *
 * 与 V2 版的差别：
 *   - V2/Solidly 的 Synt 事件给两储备；V3 的 Swap 事件给的是 sqrtPriceX96。
 *   - 两个池子是同一个交易对时，小数位会抵消，所以价差可以直接比较：
 *         ratio = (sqrtP_A / sqrtP_B)^2 ，gapBps = |ratio - 1| * 10000
 *     不需要知道 token 顺序，也不需要知道 decimals。
 *
 * 判定逻辑与 V2 版一致（候选 → 撑满 confirmBlocks 个源块 → 才执行）。
 */
contract WindowGuardV3 is AbstractReactive {
    struct Pool {
        uint160 sqrtP; // 与 seen 打包在同一个槽（168 bit），每次事件只写一个槽
        bool seen;
    }

    uint256 public immutable originChainId;
    uint256 public immutable destChainId;
    address public immutable author;
    address public immutable poolAAddr;
    address public immutable poolBAddr;
    address public recorder;
    uint256 public immutable swapTopic0;

    Pool public poolA;
    Pool public poolB;

    uint256 public minGapBps;
    uint256 public confirmBlocks;
    /// @notice 开火后的冷却块数：同一段缺口只允许开一次火，避免"缺口挂几小时、反复开枪"。
    uint256 public cooldownBlocks;
    /// @notice 自补检查的间隔（块）。0 = 每次都检查（最贵）。
    /// 动机：selfFund() 要读 SYSTEM.reserves + SYSTEM.debt（两个外部冷调用，约 5–10k gas），
    /// 而一次补 0.1 lREACT 够跑七八次判定，没必要每次都被叫醒都去问一遍。
    uint256 public fundCheckInterval;
    uint256 public lastFundCheckBlock;

    /// @notice 候选打包成一个槽（1+64+32 = 97 bit），开候选从 3 次 SSTORE 降到 1 次。
    struct Candidate {
        bool active;
        uint64 startBlock;
        uint32 peakGapBps;
    }
    Candidate public candidate;

    uint256 public lastFireBlock;
    /// @notice 回调 gas 上限。注意：回调代理固定吃掉约 200,000，再加 intrinsic 约 25,000，
    /// 剩下的才是目标函数的可用额度。目标只是记账时 40 万足够；
    /// 但目标要做真实 swap（报价 + 授权 + 路由调用）就需要 ≥ 120 万，否则会静默 OOG。
    uint64 public constant CALLBACK_GAS = 1_200_000;

    uint256 public candidateCount;
    uint256 public expiredCount;
    uint256 public firedCount;

    /// ---- 链上自给自足：合约用自己的余额给自己补储备 ----
    /// 动机：一旦欠费就被拉黑、react() 不再被调用，那时再补已经晚了。
    /// 所以要在 react() 里主动补，让欠费根本没机会发生。
    uint256 public constant RESERVE_FLOOR = 0.05 ether; // 储备低于此值就补
    uint256 public constant TOPUP_CHUNK = 0.1 ether; // 每次补这么多
    uint256 public topUpCount;
    uint256 public topUpTotal;
    /// @notice 自补总额上限（0 = 不限制）。到顶就停止自补，等于给自动续命装了个预算闸。
    uint256 public maxSelfFundTotal;

    event SelfFunded(uint256 amount, uint256 reservesBefore, uint256 debtBefore);
    event Withdrawn(address indexed to, uint256 amount);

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
        uint256 swapTopic0_,
        address recorder_,
        uint256 minGapBps_,
        uint256 confirmBlocks_
    ) payable {
        originChainId = originChainId_;
        destChainId = destChainId_;
        swapTopic0 = swapTopic0_;
        recorder = recorder_;
        minGapBps = minGapBps_;
        confirmBlocks = confirmBlocks_ == 0 ? 1 : confirmBlocks_;
        cooldownBlocks = 50; // 默认开火后冷却 50 个源块（Base 上 10 秒；Ethereum Sepolia 上约 10 分钟）
        fundCheckInterval = 100; // 默认每 100 块查一次储备，避免每次 react 都做两次外部冷调用
        author = msg.sender;
        poolAAddr = poolA_;
        poolBAddr = poolB_;
        _subscribe(poolA_);
        _subscribe(poolB_);
    }

    /// @notice 兼容旧读法的视图（addr 已改为 immutable，不占存储）。
    function poolAInfo() external view returns (address addr, uint160 sqrtP, bool seen) {
        return (poolAAddr, poolA.sqrtP, poolA.seen);
    }

    function poolBInfo() external view returns (address addr, uint160 sqrtP, bool seen) {
        return (poolBAddr, poolB.sqrtP, poolB.seen);
    }

    /// @notice 设置冷却块数（作者可调）。0 = 不冷却。
    function setCooldown(uint256 blocks_) external {
        require(msg.sender == author, "not author");
        cooldownBlocks = blocks_;
    }

    /// @notice 设置自补检查间隔（作者可调）。0 = 每次都查（最贵），建议 100。
    function setFundCheckInterval(uint256 blocks_) external {
        require(msg.sender == author, "not author");
        fundCheckInterval = blocks_;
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
        SYSTEM.subscribe(originChainId, pool_, swapTopic0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        emit Subscribed(originChainId, pool_);
    }    function _unsubscribe(address pool_) internal {
        SYSTEM.unsubscribe(originChainId, pool_, swapTopic0, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
    }

    function setActive(bool active_) external {
        require(msg.sender == author, "not author");
        if (active_) {
            _subscribe(poolAAddr);
            _subscribe(poolBAddr);
        } else {
            _unsubscribe(poolAAddr);
            _unsubscribe(poolBAddr);
        }
    }

    /// @dev 同一交易对的两个池子：ratio = (sqrtA / sqrtB)^2，比值的平方（unchecked 省 gas）
    function _gapBps() internal view returns (uint256) {
        uint256 sa = uint256(poolA.sqrtP);
        uint256 sb = uint256(poolB.sqrtP);
        if (sa == 0 || sb == 0) return 0;
        unchecked {
            uint256 r = (sa * 1e18) / sb;
            uint256 ratio = (r * r) / 1e18;
            uint256 diff = ratio > 1e18 ? ratio - 1e18 : 1e18 - ratio;
            return (diff * 10_000) / 1e18;
        }
    }

    /// @notice 合约本来就能接收 lREACT（AbstractPayer 自带 receive），
    /// 这里不需要重复声明 —— 那份余额就是「自给自足」的燃料罐。

    /// @notice 用自己的余额给自己补储备（任何人可调，但钱只会进自己的储备）。
    /// @return amount 实际补充的数量
    function selfFund() public returns (uint256 amount) {
        if (address(this).balance == 0) return 0;
        if (maxSelfFundTotal != 0 && topUpTotal >= maxSelfFundTotal) return 0; // 预算闸
        ILedger ledger = ILedger(address(SYSTEM));
        uint256 res = ledger.reserves(address(this));
        uint256 dbt = ledger.debt(address(this));
        if (res >= RESERVE_FLOOR && dbt == 0) return 0;

        uint256 bal = address(this).balance;
        amount = bal < TOPUP_CHUNK ? bal : TOPUP_CHUNK;
        if (maxSelfFundTotal != 0 && topUpTotal + amount > maxSelfFundTotal) {
            amount = maxSelfFundTotal - topUpTotal;
        }
        if (amount == 0) return 0;

        ledger.depositTo{ value: amount }(address(this));
        topUpCount += 1;
        topUpTotal += amount;
        emit SelfFunded(amount, res, dbt);
    }

    /// @notice 设置自补预算上限（作者可调）。0 = 不限制。
    function setMaxSelfFundTotal(uint256 value_) external {
        require(msg.sender == author, "not author");
        maxSelfFundTotal = value_;
    }

    /// @notice 取回合约里剩余的 lREACT —— 钱进得去也必须出得来。
    function withdraw(uint256 amount_) external {
        require(msg.sender == author, "not author");
        uint256 bal = address(this).balance;
        uint256 amount = amount_ > bal ? bal : amount_;
        if (amount == 0) return;
        (bool ok,) = payable(author).call{ value: amount }("");
        require(ok, "send failed");
        emit Withdrawn(author, amount);
    }

    /// @notice 一次取回全部余额。
    function withdrawAll() external {
        require(msg.sender == author, "not author");
        uint256 amount = address(this).balance;
        if (amount == 0) return;
        (bool ok,) = payable(author).call{ value: amount }("");
        require(ok, "send failed");
        emit Withdrawn(author, amount);
    }

    /// @inheritdoc IReactive
    function react(LogRecord memory log_) external onlySystem {
        // 自补：按块节流，避免每次 react 都去做两次外部冷调用（≈5–10k gas）。
        // 一次补 0.1 lREACT 够跑七八次判定，所以"每 100 块查一次"完全够用。
        if (address(this).balance > 0) {
            uint256 interval = fundCheckInterval;
            uint256 lastCheck = lastFundCheckBlock;
            if (interval == 0 || lastCheck == 0 || log_.blockNumber >= lastCheck + interval) {
                lastFundCheckBlock = log_.blockNumber;
                selfFund();
            }
        }

        if (log_.topic0 != swapTopic0 || log_.chainId != originChainId) return;
        if (log_.opCode != 3) return; // Swap: 两个 indexed 参数 + topic0

        // data = (amount0, amount1, sqrtPriceX96, liquidity, tick)
        // 内存里 bytes 的布局：d 处是长度，数据从 d+32 开始；故 sqrtPriceX96 在 d+96
        // （曾误读 d+128，取到的是 liquidity，表现为"价差恒为 0 / 数值荒诞"）
        bytes memory d = log_.data;
        if (d.length < 160) return;
        uint160 sqrtP;
        assembly {
            sqrtP := mload(add(d, 96))
        }
        if (sqrtP == 0) return;

        if (log_.contractAddress == poolAAddr) {
            if (poolA.sqrtP == sqrtP && poolA.seen) return; // 价格没变就不写存储（省 20k）
            poolA.sqrtP = sqrtP;
            if (!poolA.seen) poolA.seen = true;
        } else if (log_.contractAddress == poolBAddr) {
            if (poolB.sqrtP == sqrtP && poolB.seen) return;
            poolB.sqrtP = sqrtP;
            if (!poolB.seen) poolB.seen = true;
        } else {
            return;
        }
        if (!poolA.seen || !poolB.seen) return;

        // 冷却期内不判定（同一段缺口只开一次火，最省 gas 的一条）
        uint256 lastFire = lastFireBlock;
        if (lastFire != 0 && log_.blockNumber < lastFire + cooldownBlocks) return;

        uint256 gapBps = _gapBps();

        if (gapBps < minGapBps) {
            if (candidate.active) {
                emit CandidateExpired(uint64(candidate.startBlock), log_.blockNumber - candidate.startBlock, candidate.peakGapBps);
                expiredCount += 1;
                candidate.active = false;
            }
            return;
        }

        if (!candidate.active) {
            candidate = Candidate({ active: true, startBlock: uint64(log_.blockNumber), peakGapBps: uint32(gapBps) });
            candidateCount += 1;
            emit CandidateOpened(log_.blockNumber, gapBps);
            return;
        }

        if (gapBps > candidate.peakGapBps) candidate.peakGapBps = uint32(gapBps);

        uint256 ageBlocks = log_.blockNumber - candidate.startBlock;
        if (ageBlocks < confirmBlocks) {
            emit CandidatePersisting(log_.blockNumber, ageBlocks, gapBps);
            return;
        }

        if (log_.blockNumber == lastFireBlock) return;
        lastFireBlock = log_.blockNumber;
        firedCount += 1;
        emit Fired(log_.blockNumber, gapBps, ageBlocks);

        bytes memory payload = abi.encodeWithSignature(
            "record(address,uint256,uint256,uint256,uint256)",
            address(0),
            candidate.startBlock,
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
