// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.29;

import { AbstractPayer } from "./lib/reactive/base/AbstractPayer.sol";
import { IPayable } from "./lib/reactive/interfaces/IPayable.sol";

/**
 * @title LoopRecorder
 * @notice 目标链上的回调接收方：把一次窗口的三个时间戳落地，形成可查询的延迟样本。
 *         origin   = 源事件所在块 / 交易
 *         reactive = Reactive 处理那一拍的 block.timestamp
 *         callback = 本合约收到回调的 block.timestamp（即环路终点）
 *
 * 注意：回调发送方（Reactive 合约）地址在部署时还不知道（它部署在 Lasna），
 * 所以这里做成「作者可回填」而不是 immutable —— 先后部署顺序不再受限。
 */
contract LoopRecorder is AbstractPayer {
    struct Sample {
        uint256 originBlock;
        uint256 originTx;
        uint256 reactiveTs;
        uint256 gapBps;
        uint256 callbackTs;
    }

    error CallbackNotAuthorized(address sender_, address expected_);

    Sample[] public samples;
    address public immutable author;
    address public immutable callbackProxy;
    address public callbackSender;

    event Recorded(
        uint256 indexed index,
        uint256 indexed originBlock,
        uint256 originTx,
        uint256 reactiveTs,
        uint256 callbackTs,
        uint256 gapBps
    );
    event CallbackSenderSet(address indexed sender);

    modifier onlyCallbackSender(address sender_) {
        if (sender_ != callbackSender) revert CallbackNotAuthorized(sender_, callbackSender);
        _;
    }

    constructor(IPayable callbackProxy_) AbstractPayer(callbackProxy_) {
        author = msg.sender;
        callbackProxy = address(callbackProxy_);
    }

    /// @notice 部署 Reactive 合约之后回填它的地址。
    function setCallbackSender(address sender_) external {
        require(msg.sender == author, "not author");
        callbackSender = sender_;
        emit CallbackSenderSet(sender_);
    }

    /// @notice 由回调代理调用；第一个参数是注入进来的 Reactive 合约地址，用于鉴权。
    function record(
        address sender_,
        uint256 originBlock_,
        uint256 originTx_,
        uint256 reactiveTs_,
        uint256 gapBps_
    ) external onlyCallbackSender(sender_) {
        samples.push(
            Sample({
                originBlock: originBlock_,
                originTx: originTx_,
                reactiveTs: reactiveTs_,
                gapBps: gapBps_,
                callbackTs: block.timestamp
            })
        );
        emit Recorded(samples.length - 1, originBlock_, originTx_, reactiveTs_, block.timestamp, gapBps_);
    }

    function count() external view returns (uint256) {
        return samples.length;
    }
}
