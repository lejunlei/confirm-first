// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { AbstractPayer } from "./lib/reactive/base/AbstractPayer.sol";
import { IPayable } from "./lib/reactive/interfaces/IPayable.sol";

interface IERC20Sweep {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
}

/// @title ProfitSweeper —— 策略示例②：确认后把"超额利润"扫到金库地址
/// @notice 不交易、不承担市场风险：只在信号确认后，把余额里超过水位线的部分转走。
///         用来演示"同一个护栏换个执行器，动作完全不同"。
contract ProfitSweeper is AbstractPayer {
    address public immutable author;
    IERC20Sweep public immutable token;
    address public treasury;
    address public callbackSender;

    uint256 public watermark = 0; // 水位线：余额低于此值不动
    uint256 public minSweep = 1_000_000; // 单次至少扫这么多（6 位）
    bool public paused;

    uint256 public sweeps;
    uint256 public sweptTotal;
    uint256 public skipped;
    uint256 public lastSweepBlock;

    event Swept(uint256 amount, address to, uint256 originBlock, uint256 gapBps);
    event Skipped(bytes32 reason, uint256 originBlock, uint256 gapBps);
    event Configured(uint256 watermark, uint256 minSweep, address treasury);

    modifier onlyAuthor() {
        require(msg.sender == author, "not author");
        _;
    }

    constructor(IPayable callbackProxy_, address token_, address treasury_) AbstractPayer(callbackProxy_) {
        author = msg.sender;
        token = IERC20Sweep(token_);
        treasury = treasury_;
    }

    function setCallbackSender(address s_) external onlyAuthor {
        callbackSender = s_;
    }

    function setConfig(uint256 watermark_, uint256 minSweep_, address treasury_, bool paused_) external onlyAuthor {
        require(treasury_ != address(0), "treasury 0");
        watermark = watermark_;
        minSweep = minSweep_;
        treasury = treasury_;
        paused = paused_;
        emit Configured(watermark_, minSweep_, treasury_);
    }

    /// @notice 与护栏 payload 同签名
    function record(address sender_, uint256 originBlock_, uint256, uint256, uint256 gapBps_) external {
        require(sender_ == callbackSender, "not cb sender");
        if (paused) {
            skipped += 1;
            emit Skipped("paused", originBlock_, gapBps_);
            return;
        }
        uint256 bal = token.balanceOf(address(this));
        if (bal <= watermark + minSweep) {
            skipped += 1;
            emit Skipped("belowWatermark", originBlock_, gapBps_);
            return;
        }
        uint256 amount = bal - watermark;
        require(token.transfer(treasury, amount), "transfer failed");
        sweeps += 1;
        sweptTotal += amount;
        lastSweepBlock = block.number;
        emit Swept(amount, treasury, originBlock_, gapBps_);
    }

    /// @notice 作者可取回（托管型必须有出口）
    function withdraw(uint256 amount_) external onlyAuthor {
        require(token.transfer(msg.sender, amount_), "transfer failed");
    }

    function balance() external view returns (uint256) {
        return token.balanceOf(address(this));
    }
}
