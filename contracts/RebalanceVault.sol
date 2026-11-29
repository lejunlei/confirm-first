// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { AbstractPayer } from "./lib/reactive/base/AbstractPayer.sol";
import { IPayable } from "./lib/reactive/interfaces/IPayable.sol";

interface IERC20Min {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

interface IUniswapV3Pool {
    function slot0()
        external
        view
        returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked);

    function liquidity() external view returns (uint128);
}

interface ISwapRouter02 {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata params_) external payable returns (uint256 amountOut);
}

/// @title RebalanceVault —— 跨池再平衡执行器
/// @notice 信号是"两池价差"，动作必须也是相对量：在便宜池买入、在贵池卖出，一次原子往返，赚确定性收敛。
///         不做任何方向的现货下注；进出都是 USDC。
contract RebalanceVault is AbstractPayer {
    address public immutable author;
    IERC20Min public immutable usdc;
    IERC20Min public immutable weth;
    ISwapRouter02 public immutable router;
    IUniswapV3Pool public immutable poolA;
    IUniswapV3Pool public immutable poolB;
    uint24 public immutable feeA;
    uint24 public immutable feeB;

    address public callbackSender;

    /// @dev 当前 tick 内的虚拟储备（V3 ≡ 恒定乘积）
    struct Curve {
        uint256 x1;
        uint256 y1;
        uint256 x2;
        uint256 y2;
        uint256 f1;
        uint256 f2;
    }

    /// @notice 是否按缺口自动定单量（关闭则用 tradeUsdc）
    bool public autoSize = true;

    // 参数
    uint256 public tradeUsdc = 1_000_000; // 每轮投入 1 USDC（6 位）
    uint256 public minProfitBps = 50; // 净利下限（bps，已扣双边手续费）
    uint256 public maxRounds = 20;
    uint256 public cooldownBlocks = 300;
    uint256 public slippageBps = 200;
    /// @notice 单腿允许推动价格的最大幅度（bps）。它同时封顶三件事：
    ///         ①滑点 ②跨过的 tick 数（= gas）③被夹的空间
    uint256 public priceMoveBps = 500;
    /// @notice 单轮投入硬上限，参数误设也越不过去
    uint256 public maxTradeUsdc = 10_000_000; // 10 USDC
    bool public paused;

    // 状态
    uint256 public rounds;
    uint256 public skipped;
    uint256 public profitUsdc; // 累计净利（USDC，6 位）
    uint256 public lastRoundBlock;
    uint256 public lastWethMid;
    uint256 public lastUsdcOut;
    uint256 public lastProfitBps;
    uint256 public lastMinOut1;
    uint256 public lastMinOut2;

    event Rebalanced(uint256 usdcIn, uint256 wethMid, uint256 usdcOut, uint256 profitBps, uint256 originBlock, uint256 peakGapBps);
    event Skipped(bytes32 reason, uint256 originBlock, uint256 peakGapBps);
    event Deposited(address token, uint256 amount);
    event Withdrawn(address token, uint256 amount);

    modifier onlyAuthor() {
        require(msg.sender == author, "not author");
        _;
    }

    constructor(IPayable callbackProxy_, address usdc_, address weth_, address router_, address poolA_, address poolB_, uint24 feeA_, uint24 feeB_)
        AbstractPayer(callbackProxy_)
    {
        author = msg.sender;
        usdc = IERC20Min(usdc_);
        weth = IERC20Min(weth_);
        router = ISwapRouter02(router_);
        poolA = IUniswapV3Pool(poolA_);
        poolB = IUniswapV3Pool(poolB_);
        feeA = feeA_;
        feeB = feeB_;
        // 授权一次性给满：回调主路径里就不必再 approve（省 ~46k gas）
        IERC20Min(usdc_).approve(router_, type(uint256).max);
        IERC20Min(weth_).approve(router_, type(uint256).max);
    }

    // ── 参数与资金 ─────────────────────────────────────────────
    function setCallbackSender(address sender_) external onlyAuthor {
        callbackSender = sender_;
    }

    function setParams(uint256 tradeUsdc_, uint256 minProfitBps_, uint256 maxRounds_, uint256 cooldownBlocks_, uint256 slippageBps_, bool paused_) external onlyAuthor {
        require(tradeUsdc_ > 0, "trade 0");
        require(slippageBps_ < 2000, "slip too big");
        _setParams(tradeUsdc_, minProfitBps_, maxRounds_, cooldownBlocks_, slippageBps_, paused_);
    }

    /// @notice 带风控参数的版本：单腿价格上限 + 单轮投入硬顶
    function setRiskParams(uint256 priceMoveBps_, uint256 maxTradeUsdc_) external onlyAuthor {
        require(priceMoveBps_ > 0 && priceMoveBps_ <= 5000, "move out of range");
        require(maxTradeUsdc_ > 0, "max trade 0");
        priceMoveBps = priceMoveBps_;
        maxTradeUsdc = maxTradeUsdc_;
    }

    function _setParams(uint256 tradeUsdc_, uint256 minProfitBps_, uint256 maxRounds_, uint256 cooldownBlocks_, uint256 slippageBps_, bool paused_) internal {
        tradeUsdc = tradeUsdc_;
        minProfitBps = minProfitBps_;
        maxRounds = maxRounds_;
        cooldownBlocks = cooldownBlocks_;
        slippageBps = slippageBps_;
        paused = paused_;
    }

    function setPaused(bool paused_) external onlyAuthor {
        paused = paused_;
    }

    function setAutoSize(bool on_) external onlyAuthor {
        autoSize = on_;
    }

    /// @notice 存入 USDC（先在 USDC 合约上 approve 本合约）
    function deposit(uint256 amount_) external onlyAuthor {
        usdc.transferFrom(msg.sender, address(this), amount_);
        emit Deposited(address(usdc), amount_);
    }

    function depositWETH(uint256 amount_) external onlyAuthor {
        weth.transferFrom(msg.sender, address(this), amount_);
        emit Deposited(address(weth), amount_);
    }

    function withdrawUSDC(uint256 amount_) external onlyAuthor {
        usdc.transfer(msg.sender, amount_);
        emit Withdrawn(address(usdc), amount_);
    }

    function withdrawWETH(uint256 amount_) external onlyAuthor {
        weth.transfer(msg.sender, amount_);
        emit Withdrawn(address(weth), amount_);
    }

    function withdrawAll() external onlyAuthor {
        uint256 u = usdc.balanceOf(address(this));
        uint256 w = weth.balanceOf(address(this));
        if (u > 0) usdc.transfer(msg.sender, u);
        if (w > 0) weth.transfer(msg.sender, w);
        emit Withdrawn(address(usdc), u);
        emit Withdrawn(address(weth), w);
    }

    // ── 视图 ───────────────────────────────────────────────────
    function usdcBalance() external view returns (uint256) {
        return usdc.balanceOf(address(this));
    }

    function wethBalance() external view returns (uint256) {
        return weth.balanceOf(address(this));
    }

    /// @notice 当前两池的原始价（token1_raw per token0_raw 的平方，即 sqrtP²），用于判断哪边便宜
    function prices() public view returns (uint256 p2A, uint256 p2B) {
        (uint160 sA,,,,,,) = poolA.slot0();
        (uint160 sB,,,,,,) = poolB.slot0();
        p2A = uint256(sA) * uint256(sA);
        p2B = uint256(sB) * uint256(sB);
    }

    /// @dev priceRaw 越大 → 同样 USDC 换到的 WETH 越多 → 那边更便宜
    function _aIsCheaper() internal view returns (bool) {
        (uint256 p2A, uint256 p2B) = prices();
        return p2A >= p2B;
    }

    function _fees() internal view returns (uint256 feeCheap, uint256 feeRich) {
        bool aCher = _aIsCheaper();
        feeCheap = aCher ? uint256(feeA) : uint256(feeB);
        feeRich = aCher ? uint256(feeB) : uint256(feeA);
    }

    /// @dev 当前 tick 内的虚拟储备。V3 在 tick 内等价于恒定乘积池：
    ///      x = L·2^96/sqrtP（token0），y = L·sqrtP/2^96（token1）
    function _curve() internal view returns (Curve memory c) {
        bool aCher = _aIsCheaper();
        IUniswapV3Pool p1 = aCher ? poolA : poolB; // 便宜池：买 WETH
        IUniswapV3Pool p2 = aCher ? poolB : poolA; // 贵池：卖 WETH
        (uint160 s1,,,,,,) = p1.slot0();
        (uint160 s2,,,,,,) = p2.slot0();
        uint128 l1 = p1.liquidity();
        uint128 l2 = p2.liquidity();
        c.x1 = (uint256(l1) << 96) / uint256(s1);
        c.y1 = (uint256(l1) * uint256(s1)) >> 96;
        c.x2 = (uint256(l2) << 96) / uint256(s2);
        c.y2 = (uint256(l2) * uint256(s2)) >> 96;
        c.f1 = aCher ? uint256(feeA) : uint256(feeB);
        c.f2 = aCher ? uint256(feeB) : uint256(feeA);
    }

    /// @notice 在给定规模下的净利（USDC raw），**含自身价格冲击**：两腿都用恒定乘积公式
    function _profitAt(uint256 amountIn, Curve memory c) internal pure returns (int256) {
        if (amountIn == 0 || c.x1 == 0 || c.y1 == 0 || c.x2 == 0 || c.y2 == 0) return 0;
        uint256 inEff = (amountIn * (1_000_000 - c.f1)) / 1_000_000;
        uint256 wethOut = (c.y1 * inEff) / (c.x1 + inEff); // 第一腿：USDC→WETH
        uint256 wethEff = (wethOut * (1_000_000 - c.f2)) / 1_000_000;
        uint256 usdcBack = (c.x2 * wethEff) / (c.y2 + wethEff); // 第二腿：WETH→USDC
        return int256(usdcBack) - int256(amountIn);
    }

    /// @notice **按缺口估最优规模**：利润对规模是凹函数，三分搜索找最大点
    /// @dev 上限由调用方给（余额 / maxTradeUsdc），下限 1 wei
    function _optimalSize(Curve memory c, uint256 cap) internal pure returns (uint256) {
        if (cap <= 4) return cap;
        uint256 lo = 1;
        uint256 hi = cap;
        for (uint256 i = 0; i < 40 && hi - lo > 3; i++) {
            uint256 m1 = lo + (hi - lo) / 3;
            uint256 m2 = hi - (hi - lo) / 3;
            if (_profitAt(m1, c) < _profitAt(m2, c)) lo = m1;
            else hi = m2;
        }
        uint256 best = lo;
        int256 bestP = _profitAt(lo, c);
        for (uint256 a = lo + 1; a <= hi && a <= lo + 8; a++) {
            int256 p = _profitAt(a, c);
            if (p > bestP) { bestP = p; best = a; }
        }
        // 无利可图就返回 0：让上层走 thinEdge 跳过，而不是拿 1 wei 去试
        if (bestP <= 0) return 0;
        return best;
    }

    /// @notice 对外视图：给定规模下的预估净利（含冲击）
    function preview(uint256 amountIn) public view returns (uint256 wethMid, uint256 usdcOut, int256 profitBps) {
        Curve memory c = _curve();
        int256 p = _profitAt(amountIn, c);
        profitBps = int256(amountIn) == 0 ? int256(0) : (p * 10_000) / int256(amountIn);
        uint256 inEff = (amountIn * (1_000_000 - c.f1)) / 1_000_000;
        wethMid = c.x1 + inEff == 0 ? 0 : (c.y1 * inEff) / (c.x1 + inEff);
        usdcOut = uint256(int256(amountIn) + p);
    }

    /// @notice 对外视图：当前缺口下建议的最优单量（受 maxTradeUsdc 与余额约束）
    function suggestedSize() external view returns (uint256 size, int256 profitBps) {
        Curve memory c = _curve();
        uint256 cap = usdc.balanceOf(address(this));
        if (cap > maxTradeUsdc) cap = maxTradeUsdc;
        size = _optimalSize(c, cap);
        profitBps = size == 0 ? int256(0) : (_profitAt(size, c) * 10_000) / int256(size);
    }

    // ── 回调入口（与护栏 payload 同签名）────────────────────────
    function record(address sender_, uint256 originBlock_, uint256, uint256, uint256 peakGapBps_) external {
        require(sender_ == callbackSender, "not cb sender");

        if (paused) {
            skipped += 1;
            emit Skipped("paused", originBlock_, peakGapBps_);
            return;
        }
        if (rounds >= maxRounds) {
            skipped += 1;
            emit Skipped("maxRounds", originBlock_, peakGapBps_);
            return;
        }
        if (lastRoundBlock != 0 && block.number < lastRoundBlock + cooldownBlocks) {
            skipped += 1;
            emit Skipped("cooldown", originBlock_, peakGapBps_);
            return;
        }
        uint256 amount = _pickSize();
        if (amount == 0) {
            skipped += 1;
            // 余额为空 与 缺口不够本 是两件事，分开报
            if (usdc.balanceOf(address(this)) == 0) {
                emit Skipped("noFunds", originBlock_, peakGapBps_);
            } else {
                emit Skipped("thinEdge", originBlock_, peakGapBps_);
            }
            return;
        }

        // 先看不值不值得动手：净利不够就直接跳过，一分 gas 都不花在 swap 上
        Curve memory c = _curve();
        int256 p = _profitAt(amount, c);
        int256 bps = (p * 10_000) / int256(amount);
        if (bps < int256(minProfitBps)) {
            skipped += 1;
            emit Skipped("thinEdge", originBlock_, peakGapBps_);
            return;
        }

        _rebalance(amount, uint256(int256(amount) + p), originBlock_, peakGapBps_);
    }

    /// @dev 定单量：自动模式用三分搜索找最优点，否则用 tradeUsdc；两者都受余额与硬顶约束
    function _pickSize() internal view returns (uint256) {
        uint256 cap = usdc.balanceOf(address(this));
        if (cap > maxTradeUsdc) cap = maxTradeUsdc;
        if (!autoSize) return tradeUsdc < cap ? tradeUsdc : cap;
        return _optimalSize(_curve(), cap);
    }

    /// @notice 脱钩验证：作者直接跑一轮，量真实 gas（不经过回调）
    function debugRebalance() external onlyAuthor returns (uint256) {
        uint256 amount = _pickSize();
        Curve memory c = _curve();
        int256 p = _profitAt(amount, c);
        return _rebalance(amount, uint256(int256(amount) + p), 0, 0);
    }

    function _rebalance(uint256 amountIn, uint256 expectOut, uint256 originBlock_, uint256 peakGapBps_) internal returns (uint256) {
        bool aCher = _aIsCheaper();
        uint256 wethMid = _buyLeg(amountIn, aCher ? feeA : feeB, aCher ? poolA : poolB);
        uint256 got = _sellLeg(wethMid, expectOut, _floor(amountIn), aCher ? feeB : feeA, aCher ? poolB : poolA);
        // 后置不变量：这一轮必须真的赚够 minProfitBps，否则整笔回滚（只损失 gas，不动本金）
        require(got >= _floor(amountIn), "below profit floor");
        lastRoundBlock = block.number;
        rounds += 1;
        profitUsdc += got - amountIn;
        uint256 ratio = (got * 10_000) / amountIn;
        lastProfitBps = ratio - 10_000;
        emit Rebalanced(amountIn, wethMid, got, lastProfitBps, originBlock_, peakGapBps_);
        return got;
    }

    /// @dev 保本线：投入 + minProfitBps
    function _floor(uint256 amountIn) internal view returns (uint256) {
        return (amountIn * (10_000 + minProfitBps)) / 10_000;
    }

    function _sqrtP(IUniswapV3Pool p) internal view returns (uint160) {
        (uint160 s, , , , , , ) = p.slot0();
        return s;
    }

    /// @dev 单腿价格边界：买入腿让 sqrtP 下降、卖出腿让 sqrtP 上升，幅度由 priceMoveBps 封顶。
    ///      它同时封顶滑点、跨过的 tick 数（=gas）与被夹的空间。
    function _limit(uint160 sqrtP, bool buying) internal view returns (uint160) {
        uint256 half = priceMoveBps / 2;
        uint256 f = buying ? (10_000 - half) : (10_000 + half);
        return uint160((uint256(sqrtP) * f) / 10_000);
    }

    /// @dev 第一腿：USDC → WETH（在便宜的池子买）
    function _buyLeg(uint256 amountIn, uint24 fee_, IUniswapV3Pool pool_) internal returns (uint256) {
        (uint256 wethMid, , ) = preview(amountIn);
        uint256 minOut = (wethMid * (10_000 - slippageBps)) / 10_000;
        lastMinOut1 = minOut;
        uint160 lim = _limit(_sqrtP(pool_), true);
        uint256 got = router.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: address(usdc),
                tokenOut: address(weth),
                fee: fee_,
                recipient: address(this),
                amountIn: amountIn,
                amountOutMinimum: minOut,
                sqrtPriceLimitX96: lim
            })
        );
        lastWethMid = got;
        return got;
    }

    /// @dev 第二腿：WETH → USDC（在贵的池子卖）。下限取「保本线」与「预期×滑点」的较大者。
    function _sellLeg(uint256 wethIn, uint256 expectOut, uint256 floorOut, uint24 fee_, IUniswapV3Pool pool_) internal returns (uint256) {
        uint256 slipOut = (expectOut * (10_000 - slippageBps)) / 10_000;
        uint256 minOut = slipOut > floorOut ? slipOut : floorOut;
        lastMinOut2 = minOut;
        uint160 lim = _limit(_sqrtP(pool_), false);
        uint256 got = router.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: address(weth),
                tokenOut: address(usdc),
                fee: fee_,
                recipient: address(this),
                amountIn: wethIn,
                amountOutMinimum: minOut,
                sqrtPriceLimitX96: lim
            })
        );
        lastUsdcOut = got;
        return got;
    }
}
