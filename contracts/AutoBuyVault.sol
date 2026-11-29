// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.29;

import { AbstractPayer } from "./lib/reactive/base/AbstractPayer.sol";
import { IPayable } from "./lib/reactive/interfaces/IPayable.sol";

interface IERC20Min {
    function balanceOf(address) external view returns (uint256);

    function transfer(address, uint256) external returns (bool);

    function transferFrom(address, address, uint256) external returns (bool);

    function approve(address, uint256) external returns (bool);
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

    function exactInputSingle(ExactInputSingleParams calldata params_) external payable returns (uint256);
}

interface IUniswapV3Pool {
    function slot0() external view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked);
}

/**
 * @title AutoBuyVault
 * @notice 「抄底护栏」的执行端：价格真的崩了才买，扎针不追。
 *
 * 它接收 Reactive 护栏的回调（函数签名与护栏 payload 完全一致），
 * 在拿到「确认过的真跌」信号后，用金库里的 USDC 通过 SwapRouter02 买入 WETH。
 *
 * 四道闸（回答"要是是一直跌怎么办"）：
 *   ① maxBuys        最多买几次，到顶就停手
 *   ② cooldownBlocks 两次买入之间至少隔 N 块，分批建仓而不是追着每笔成交买
 *   ③ 预算           金库里只有用户放进去的钱，花完就买不动
 *   ④ withdraw*      用户随时把 USDC / WETH 取回
 *
 * 它不承诺止跌，只控制节奏。
 */
contract AutoBuyVault is AbstractPayer {
    address public immutable author;
    address public callbackSender; // 允许触发买入的 Reactive 合约

    IERC20Min public immutable usdc;
    IERC20Min public immutable weth;
    ISwapRouter02 public immutable router;
    IUniswapV3Pool public immutable pool;
    uint24 public immutable fee;

    uint256 public buyAmount; // 每次买多少 USDC（最小单位）
    uint256 public maxBuys; // 最多买几次
    uint256 public buys; // 已买次数
    uint256 public cooldownBlocks; // 两次买入的最小块间隔
    uint256 public slippageBps; // 滑点容忍（bps）
    uint256 public lastBuyBlock;
    bool public paused;

    uint256 public totalSpentUsdc;
    uint256 public totalBoughtWeth;
    uint256 public skipped;
    uint256 public lastMinOut;

    event Bought(uint256 usdcIn, uint256 wethOut, uint256 priceE18, uint256 originBlock, uint256 peakGapBps);
    event Skipped(bytes32 reason, uint256 originBlock, uint256 peakGapBps);
    event ParamsSet(uint256 buyAmount, uint256 maxBuys, uint256 cooldownBlocks, uint256 slippageBps, bool paused);
    event Deposited(address indexed from, uint256 amount);
    event Withdrawn(address indexed token, uint256 amount, address indexed to);
    event CallbackSenderSet(address indexed sender);

    constructor(IPayable callbackProxy_, address usdc_, address weth_, address router_, address pool_, uint24 fee_) AbstractPayer(callbackProxy_) {
        author = msg.sender;
        usdc = IERC20Min(usdc_);
        weth = IERC20Min(weth_);
        router = ISwapRouter02(router_);
        pool = IUniswapV3Pool(pool_);
        fee = fee_;
        buyAmount = 20 * 1e6; // 默认每次 20 USDC
        maxBuys = 5;
        cooldownBlocks = 50;
        slippageBps = 100; // 1%
    }

    modifier onlyAuthor() {
        require(msg.sender == author, "not author");
        _;
    }

    function setCallbackSender(address sender_) external onlyAuthor {
        callbackSender = sender_;
        emit CallbackSenderSet(sender_);
    }

    function setParams(uint256 buyAmount_, uint256 maxBuys_, uint256 cooldownBlocks_, uint256 slippageBps_, bool paused_) external onlyAuthor {
        buyAmount = buyAmount_;
        maxBuys = maxBuys_;
        cooldownBlocks = cooldownBlocks_;
        slippageBps = slippageBps_ > 1000 ? 1000 : slippageBps_;
        paused = paused_;
        emit ParamsSet(buyAmount_, maxBuys_, cooldownBlocks_, slippageBps_, paused_);
    }

    function setPaused(bool paused_) external onlyAuthor {
        paused = paused_;
        emit ParamsSet(buyAmount, maxBuys, cooldownBlocks, slippageBps, paused_);
    }

    /// @notice 用户（作者）往金库里放 USDC；先 approve 本合约。
    function deposit(uint256 amount_) external onlyAuthor {
        require(usdc.transferFrom(msg.sender, address(this), amount_), "transferFrom failed");
        emit Deposited(msg.sender, amount_);
    }

    function withdrawUSDC(uint256 amount_) external onlyAuthor {
        require(usdc.transfer(author, amount_), "transfer failed");
        emit Withdrawn(address(usdc), amount_, author);
    }

    function withdrawWETH(uint256 amount_) external onlyAuthor {
        require(weth.transfer(author, amount_), "transfer failed");
        emit Withdrawn(address(weth), amount_, author);
    }

    function usdcBalance() external view returns (uint256) {
        return usdc.balanceOf(address(this));
    }

    function wethBalance() external view returns (uint256) {
        return weth.balanceOf(address(this));
    }

    /// @notice 平均买入价（USDC per WETH，1e18 定点）；没买过返回 0
    function avgPriceE18() external view returns (uint256) {
        if (totalBoughtWeth == 0) return 0;
        return (totalSpentUsdc * 1e18) / totalBoughtWeth;
    }

    /// @dev 与护栏 payload 同签名：record(address,uint256,uint256,uint256,uint256)
    ///      第一个参数由回调代理注入 = 真正的 Reactive 合约地址
    function record(address sender_, uint256 originBlock_, uint256, uint256, uint256 peakGapBps_) external {
        require(sender_ == callbackSender, "not cb sender");

        if (paused) {
            skipped += 1;
            emit Skipped("paused", originBlock_, peakGapBps_);
            return;
        }
        if (buys >= maxBuys) {
            skipped += 1;
            emit Skipped("maxBuys", originBlock_, peakGapBps_);
            return;
        }
        if (lastBuyBlock != 0 && block.number < lastBuyBlock + cooldownBlocks) {
            skipped += 1;
            emit Skipped("cooldown", originBlock_, peakGapBps_);
            return;
        }

        uint256 bal = usdc.balanceOf(address(this));
        if (bal < buyAmount) {
            skipped += 1;
            emit Skipped("noFunds", originBlock_, peakGapBps_);
            return;
        }

        uint256 amountIn = buyAmount;
        usdc.approve(address(router), amountIn);

        _buy(amountIn, originBlock_, peakGapBps_);
    }

    /// @notice 脱钩验证入口：作者直接触发一次买入，不经过回调。
    /// 用途：在依赖 Reactive 回调之前，先证明「报价 + 授权 + swap」这条路径本身能走通。
    function debugBuy() external onlyAuthor returns (uint256) {
        uint256 amountIn = buyAmount;
        usdc.approve(address(router), amountIn);
        return _buy(amountIn, 0, 0);
    }

    function _buy(uint256 amountIn, uint256 originBlock_, uint256 peakGapBps_) internal returns (uint256 out) {
        // 滑点下限：直接读池子 slot0 的 sqrtPriceX96 算预期产出，再打折。
        // 不用 QuoterV2 —— 它在合约里会被 try/catch 吃掉或吃干 gas（内部要跑 swap），
        // 而 slot0 一次 STATICCALL 约 10k gas，对"小额、不跨 tick"的场景足够准。
        uint256 minOut = _minOut(amountIn);
        if (minOut == 0) {
            skipped += 1;
            emit Skipped("noPrice", originBlock_, peakGapBps_);
            return 0;
        }

        out = router.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: address(usdc),
                tokenOut: address(weth),
                fee: fee,
                recipient: address(this),
                amountIn: amountIn,
                amountOutMinimum: minOut,
                sqrtPriceLimitX96: 0
            })
        );

        lastBuyBlock = block.number;
        buys += 1;
        totalSpentUsdc += amountIn;
        totalBoughtWeth += out;
        lastMinOut = minOut;

        uint256 price = out == 0 ? 0 : (amountIn * 1e18) / out;
        emit Bought(amountIn, out, price, originBlock_, peakGapBps_);
    }

    /// @notice 用池子当前价格估算"至少应该换到多少"，再按 slippageBps 打折
    function _minOut(uint256 amountIn) internal view returns (uint256) {
        (uint160 sqrtP,,,,,,) = pool.slot0();
        if (sqrtP == 0) return 0;
        // priceRaw = token1_raw / token0_raw = sqrtP^2 / 2^192
        uint256 expected = (amountIn * uint256(sqrtP) * uint256(sqrtP)) >> 192;
        // 扣手续费（fee 是百万分之一单位）
        expected = (expected * (1_000_000 - uint256(fee))) / 1_000_000;
        return (expected * (10_000 - slippageBps)) / 10_000;
    }
}
