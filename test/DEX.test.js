const { expect } = require("chai");
const { ethers } = require("hardhat");

function toBN(n) {
  return ethers.utils.parseEther(n.toString());
}

function bnSqrt(value) {
  const bigIntValue = BigInt(value.toString());
  if (bigIntValue === 0n) return ethers.BigNumber.from(0);
  let z = bigIntValue;
  let x = bigIntValue / 2n + 1n;
  while (x < z) {
    z = x;
    x = (bigIntValue / x + x) / 2n;
  }
  return ethers.BigNumber.from(z.toString());
}

describe("DEX", function () {
  let dex, tokenA, tokenB;
  let owner, addr1, addr2;

  beforeEach(async function () {
    [owner, addr1, addr2] = await ethers.getSigners();

    const MockERC20 = await ethers.getContractFactory("MockERC20");
    tokenA = await MockERC20.deploy("Token A", "TKA");
    tokenB = await MockERC20.deploy("Token B", "TKB");

    const DEX = await ethers.getContractFactory("DEX");
    dex = await DEX.deploy(tokenA.address, tokenB.address);

    await tokenA.approve(dex.address, toBN(1_000_000));
    await tokenB.approve(dex.address, toBN(1_000_000));
  });

  describe("Liquidity Management", function () {
    it("should allow initial liquidity provision", async function () {
      await dex.addLiquidity(toBN(100), toBN(200));
      const reserves = await dex.getReserves();
      expect(reserves[0]).to.equal(toBN(100));
      expect(reserves[1]).to.equal(toBN(200));
    });

    it("should mint correct LP tokens for first provider", async function () {
      const tx = await dex.addLiquidity(toBN(100), toBN(200));
      const receipt = await tx.wait();
      const liquidityMinted = receipt.events.find((e) => e.event === "LiquidityAdded").args.liquidityMinted;
      const expected = bnSqrt(toBN(100).mul(toBN(200)));
      expect(liquidityMinted).to.equal(expected);
      expect(await dex.totalLiquidity()).to.equal(expected);
      expect(await dex.liquidity(owner.address)).to.equal(expected);
    });

    it("should allow subsequent liquidity additions", async function () {
      await dex.addLiquidity(toBN(100), toBN(200));
      const totalLiqBefore = await dex.totalLiquidity();
      const [reserveABefore, reserveBBefore] = await dex.getReserves();
      const secondTx = await dex.addLiquidity(toBN(50), toBN(100));
      const receipt = await secondTx.wait();
      const minted = receipt.events.find((e) => e.event === "LiquidityAdded").args.liquidityMinted;
      const expectedFromA = toBN(50).mul(totalLiqBefore).div(reserveABefore);
      const expectedFromB = toBN(100).mul(totalLiqBefore).div(reserveBBefore);
      const expected = expectedFromA.lt(expectedFromB) ? expectedFromA : expectedFromB;
      expect(minted).to.equal(expected);
      const reserves = await dex.getReserves();
      expect(reserves[0]).to.equal(toBN(150));
      expect(reserves[1]).to.equal(toBN(300));
    });

    it("should maintain price ratio on liquidity addition", async function () {
      await dex.addLiquidity(toBN(10), toBN(20));
      await expect(dex.addLiquidity(toBN(10), toBN(30))).to.be.revertedWith("Ratio mismatch");
    });

    it("should allow partial liquidity removal", async function () {
      await dex.addLiquidity(toBN(100), toBN(200));
      const totalLiq = await dex.totalLiquidity();
      const half = totalLiq.div(2);
      await dex.removeLiquidity(half);
      const reserves = await dex.getReserves();
      expect(reserves[0]).to.equal(toBN(50));
      expect(reserves[1]).to.equal(toBN(100));
    });

    it("should return correct token amounts on liquidity removal", async function () {
      await dex.addLiquidity(toBN(40), toBN(80));
      const liq = await dex.totalLiquidity();
      const [amountA, amountB] = await dex.callStatic.removeLiquidity(liq);
      expect(amountA).to.equal(toBN(40));
      expect(amountB).to.equal(toBN(80));
    });

    it("should revert on zero liquidity addition", async function () {
      await expect(dex.addLiquidity(0, 0)).to.be.revertedWith("Zero amount");
    });

    it("should revert when removing more liquidity than owned", async function () {
      await dex.addLiquidity(toBN(5), toBN(10));
      await expect(dex.removeLiquidity(toBN(100))).to.be.revertedWith("Exceeds balance");
    });
  });

  describe("Token Swaps", function () {
    beforeEach(async function () {
      await dex.addLiquidity(toBN(100), toBN(200));
    });

    it("should swap token A for token B", async function () {
      await tokenA.mint(addr1.address, toBN(10));
      await tokenA.connect(addr1).approve(dex.address, toBN(10));
      const amountOut = await dex.connect(addr1).callStatic.swapAForB(toBN(10));
      expect(amountOut).to.be.gt(0);
      await dex.connect(addr1).swapAForB(toBN(10));
      const balanceB = await tokenB.balanceOf(addr1.address);
      expect(balanceB).to.equal(amountOut);
    });

    it("should swap token B for token A", async function () {
      await tokenB.mint(addr1.address, toBN(20));
      await tokenB.connect(addr1).approve(dex.address, toBN(20));
      const amountOut = await dex.connect(addr1).callStatic.swapBForA(toBN(20));
      await dex.connect(addr1).swapBForA(toBN(20));
      const balanceA = await tokenA.balanceOf(addr1.address);
      expect(balanceA).to.equal(amountOut);
    });

    it("should calculate correct output amount with fee", async function () {
      const amountIn = toBN(10);
      const expected = await dex.getAmountOut(amountIn, toBN(100), toBN(200));
      const quoted = await dex.callStatic.swapAForB(amountIn);
      expect(quoted).to.equal(expected);
    });

    it("should update reserves after swap", async function () {
      await tokenA.mint(addr1.address, toBN(5));
      await tokenA.connect(addr1).approve(dex.address, toBN(5));
      const out = await dex.connect(addr1).callStatic.swapAForB(toBN(5));
      await dex.connect(addr1).swapAForB(toBN(5));
      const reserves = await dex.getReserves();
      expect(reserves[0]).to.equal(toBN(105));
      expect(reserves[1]).to.equal(toBN(200).sub(out));
    });

    it("should increase k after swap due to fees", async function () {
      const kBefore = (await dex.getReserves())[0].mul((await dex.getReserves())[1]);
      await tokenA.mint(addr1.address, toBN(10));
      await tokenA.connect(addr1).approve(dex.address, toBN(10));
      await dex.connect(addr1).swapAForB(toBN(10));
      const reservesAfter = await dex.getReserves();
      const kAfter = reservesAfter[0].mul(reservesAfter[1]);
      expect(kAfter).to.be.gt(kBefore);
    });

    it("should revert on zero swap amount", async function () {
      await expect(dex.swapAForB(0)).to.be.revertedWith("Zero amount");
      await expect(dex.swapBForA(0)).to.be.revertedWith("Zero amount");
    });

    it("should handle large swaps with high price impact", async function () {
      await tokenB.mint(addr1.address, toBN(150));
      await tokenB.connect(addr1).approve(dex.address, toBN(150));
      const out = await dex.connect(addr1).callStatic.swapBForA(toBN(150));
      expect(out).to.be.gt(0);
      await dex.connect(addr1).swapBForA(toBN(150));
      const reserves = await dex.getReserves();
      expect(reserves[0]).to.be.lt(toBN(100));
      expect(reserves[1]).to.be.gt(toBN(200));
    });

    it("should handle multiple consecutive swaps", async function () {
      await tokenA.mint(addr1.address, toBN(5));
      await tokenB.mint(addr1.address, toBN(10));
      await tokenA.connect(addr1).approve(dex.address, toBN(5));
      await tokenB.connect(addr1).approve(dex.address, toBN(10));
      await dex.connect(addr1).swapAForB(toBN(2));
      await dex.connect(addr1).swapBForA(toBN(5));
      await dex.connect(addr1).swapAForB(toBN(3));
      const reserves = await dex.getReserves();
      expect(reserves[0]).to.be.gt(0);
      expect(reserves[1]).to.be.gt(0);
    });
  });

  describe("Price Calculations", function () {
    it("should return correct initial price", async function () {
      await dex.addLiquidity(toBN(50), toBN(150));
      const price = await dex.getPrice();
      const expected = toBN(150).mul(ethers.constants.WeiPerEther).div(toBN(50));
      expect(price).to.equal(expected);
    });

    it("should update price after swaps", async function () {
      await dex.addLiquidity(toBN(100), toBN(200));
      const priceBefore = await dex.getPrice();
      await tokenA.mint(addr1.address, toBN(10));
      await tokenA.connect(addr1).approve(dex.address, toBN(10));
      await dex.connect(addr1).swapAForB(toBN(10));
      const priceAfter = await dex.getPrice();
      expect(priceAfter).to.not.equal(priceBefore);
    });

    it("should handle price queries with zero reserves gracefully", async function () {
      const price = await dex.getPrice();
      expect(price).to.equal(0);
    });
  });

  describe("Fee Distribution", function () {
    it("should accumulate fees for liquidity providers", async function () {
      await dex.addLiquidity(toBN(100), toBN(200));
      await tokenA.mint(addr1.address, toBN(20));
      await tokenA.connect(addr1).approve(dex.address, toBN(20));
      await dex.connect(addr1).swapAForB(toBN(20));
      const liq = await dex.totalLiquidity();
      const [outA, outB] = await dex.callStatic.removeLiquidity(liq);
      // Fees grow k and increase pool value; tokenA should have grown while tokenB shrinks slightly
      expect(outA).to.be.gt(toBN(100));
      expect(outB).to.be.lt(toBN(200));
      const reserves = await dex.getReserves();
      const kBefore = toBN(100).mul(toBN(200));
      const kAfter = reserves[0].mul(reserves[1]);
      expect(kAfter).to.be.gt(kBefore);
    });

    it("should distribute fees proportionally to LP share", async function () {
      // owner adds base liquidity
      await dex.addLiquidity(toBN(100), toBN(200));
      // addr1 adds equal proportion
      await tokenA.mint(addr1.address, toBN(100));
      await tokenB.mint(addr1.address, toBN(200));
      await tokenA.connect(addr1).approve(dex.address, toBN(100));
      await tokenB.connect(addr1).approve(dex.address, toBN(200));
      await dex.connect(addr1).addLiquidity(toBN(100), toBN(200));

      await tokenA.mint(addr2.address, toBN(30));
      await tokenA.connect(addr2).approve(dex.address, toBN(30));
      await dex.connect(addr2).swapAForB(toBN(30));

      const totalLiq = await dex.totalLiquidity();
      const ownerLiq = await dex.liquidity(owner.address);
      const addr1Liq = await dex.liquidity(addr1.address);

      const ownerShareA = (await dex.callStatic.removeLiquidity(ownerLiq))[0];
      const addr1ShareA = (await dex.callStatic.removeLiquidity(addr1Liq))[0];

      const ratio = ownerShareA.mul(1000).div(addr1ShareA);
      expect(ratio).to.be.closeTo(ethers.BigNumber.from(1000), 20);
    });
  });

  describe("Edge Cases", function () {
    it("should handle very small liquidity amounts", async function () {
      const tinyA = ethers.BigNumber.from(10);
      const tinyB = ethers.BigNumber.from(20);
      await tokenA.approve(dex.address, tinyA);
      await tokenB.approve(dex.address, tinyB);
      await dex.addLiquidity(tinyA, tinyB);
      const reserves = await dex.getReserves();
      expect(reserves[0]).to.equal(tinyA);
      expect(reserves[1]).to.equal(tinyB);
    });

    it("should handle very large liquidity amounts", async function () {
      const big = ethers.utils.parseEther("100000");
      await tokenA.approve(dex.address, big);
      await tokenB.approve(dex.address, big.mul(2));
      await dex.addLiquidity(big, big.mul(2));
      const reserves = await dex.getReserves();
      expect(reserves[0]).to.equal(big);
      expect(reserves[1]).to.equal(big.mul(2));
    });

    it("should prevent unauthorized access", async function () {
      await dex.addLiquidity(toBN(10), toBN(20));
      await expect(dex.connect(addr1).removeLiquidity(toBN(1))).to.be.revertedWith("Exceeds balance");
    });
  });

  describe("Events", function () {
    it("should emit LiquidityAdded event", async function () {
      await expect(dex.addLiquidity(toBN(10), toBN(20)))
        .to.emit(dex, "LiquidityAdded")
        .withArgs(owner.address, toBN(10), toBN(20), await dex.callStatic.addLiquidity(toBN(10), toBN(20)));
    });

    it("should emit LiquidityRemoved event", async function () {
      await dex.addLiquidity(toBN(10), toBN(20));
      const liq = await dex.totalLiquidity();
      await expect(dex.removeLiquidity(liq))
        .to.emit(dex, "LiquidityRemoved")
        .withArgs(owner.address, toBN(10), toBN(20), liq);
    });

    it("should emit Swap event", async function () {
      await dex.addLiquidity(toBN(50), toBN(100));
      await tokenA.mint(addr1.address, toBN(5));
      await tokenA.connect(addr1).approve(dex.address, toBN(5));
      const out = await dex.connect(addr1).callStatic.swapAForB(toBN(5));
      await expect(dex.connect(addr1).swapAForB(toBN(5)))
        .to.emit(dex, "Swap")
        .withArgs(addr1.address, tokenA.address, tokenB.address, toBN(5), out);
    });
  });
});
