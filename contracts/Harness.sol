// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.29;

/**
 * @title MockERC20
 * @notice 只给测试网用的极简 ERC20：够转账、够被池子记账即可，不做授权额度那些花样。
 */
contract MockERC20 {
    string public name;
    string public symbol;
    uint8 public immutable decimals;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor(string memory name_, string memory symbol_, uint8 decimals_) {
        name = name_;
        symbol = symbol_;
        decimals = decimals_;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        totalSupply += amount;
        emit Transfer(address(0), to, amount);
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) {
            require(allowed >= amount, "allowance");
            allowance[from][msg.sender] = allowed - amount;
        }
        require(balanceOf[from] >= amount, "insufficient");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        require(balanceOf[msg.sender] >= amount, "insufficient");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        emit Transfer(msg.sender, to, amount);
        return true;
    }
}

/**
 * @title HarnessPair
 * @notice 极小的恒定乘积池，只做一件事：每次 swap 都发 Sync + Swap 事件。
 *         测试网的真实 DEX 池几乎没成交，RC 永远等不到事件；这个池子保证 demo 时
 *         「源事件」一定出现，而且我们能控制价差大小。
 *
 * 事件与 Uniswap V2 完全一致（Sync(uint112,uint112) / Swap(...)），
 * 所以 Reactive 合约不需要为它写特殊分支。
 */
contract HarnessPair {
    address public immutable token0;
    address public immutable token1;
    uint256 public reserve0;
    uint256 public reserve1;

    /// @dev 必须与 Reactive 合约订阅的 topic 一致：Sync(uint256,uint256)。
    ///      Uniswap V2 用的是 Sync(uint112,uint112)（topic 不同），这里刻意用 uint256 版本，
    ///      否则订阅永远命中不了、而且不会报错。
    event Sync(uint256 reserve0, uint256 reserve1);
    event Swap(
        address indexed sender,
        uint256 amount0In,
        uint256 amount1In,
        uint256 amount0Out,
        uint256 amount1Out,
        address indexed to
    );

    constructor(address token0_, address token1_) {
        token0 = token0_;
        token1 = token1_;
    }

    function _update() internal {
        emit Sync(reserve0, reserve1);
    }

    /// @notice 加流动性（测试网用，不做 LP 份额）
    function seed(uint256 amount0, uint256 amount1) external {
        require(MockERC20(token0).transferFrom(msg.sender, address(this), amount0), "t0");
        require(MockERC20(token1).transferFrom(msg.sender, address(this), amount1), "t1");
        reserve0 += amount0;
        reserve1 += amount1;
        _update();
    }

    /// @notice 用 amount0 换 token1（0.3% 手续费），换完发 Sync + Swap
    function swap0for1(uint256 amount0In) external returns (uint256 out1) {
        require(amount0In > 0, "zero");
        require(MockERC20(token0).transferFrom(msg.sender, address(this), amount0In), "in");
        uint256 inWithFee = amount0In * 997;
        out1 = (reserve1 * inWithFee) / (reserve0 * 1000 + inWithFee);
        require(out1 > 0 && out1 < reserve1, "out");
        require(MockERC20(token1).transfer(msg.sender, out1), "out-transfer");

        reserve0 += amount0In;
        reserve1 -= out1;
        emit Swap(msg.sender, amount0In, 0, 0, out1, msg.sender);
        _update();
    }

    /// @notice 用 amount1 换 token0
    function swap1for0(uint256 amount1In) external returns (uint256 out0) {
        require(amount1In > 0, "zero");
        require(MockERC20(token1).transferFrom(msg.sender, address(this), amount1In), "in");
        uint256 inWithFee = amount1In * 997;
        out0 = (reserve0 * inWithFee) / (reserve1 * 1000 + inWithFee);
        require(out0 > 0 && out0 < reserve0, "out");
        require(MockERC20(token0).transfer(msg.sender, out0), "out-transfer");

        reserve1 += amount1In;
        reserve0 -= out0;
        emit Swap(msg.sender, 0, amount1In, out0, 0, msg.sender);
        _update();
    }

    function getReserves() external view returns (uint256, uint256) {
        return (reserve0, reserve1);
    }
}
