const hre = require("hardhat");

async function main() {
  const [deployer] = await hre.ethers.getSigners();
  console.log("Deploying with:", deployer.address);

  const MockERC20 = await hre.ethers.getContractFactory("MockERC20");
  const tokenA = await MockERC20.deploy("Token A", "TKA");
  const tokenB = await MockERC20.deploy("Token B", "TKB");
  await tokenA.deployed();
  await tokenB.deployed();
  console.log("TokenA:", tokenA.address);
  console.log("TokenB:", tokenB.address);

  const DEX = await hre.ethers.getContractFactory("DEX");
  const dex = await DEX.deploy(tokenA.address, tokenB.address);
  await dex.deployed();
  console.log("DEX:", dex.address);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
