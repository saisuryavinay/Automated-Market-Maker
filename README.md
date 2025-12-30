# DEX AMM Project

## Overview
This project implements a simplified constant-product AMM (Uniswap V2-style) DEX supporting two ERC-20 tokens, 0.3% swap fees, and LP share accounting via an integrated liquidity ledger.

## Features
- Initial and subsequent liquidity provision
- Liquidity removal with proportional share calculation
- Token swaps using constant product formula (x * y = k)
- 0.3% trading fee for liquidity providers
- LP token minting and burning

## Architecture
Contracts live in `contracts/`: `DEX.sol` handles AMM logic and LP accounting; `MockERC20.sol` supplies mintable test tokens. Hardhat drives compile, testing, and deployment with a simple script in `scripts/deploy.js`. Tests in `test/DEX.test.js` cover liquidity, swaps, pricing, fees, events, and edge cases.

## Mathematical Implementation

### Constant Product Formula
The pool maintains $k = x \times y$, where $x$ and $y$ are reserves of token A and token B. Swaps update reserves while keeping $k$ non-decreasing (fees make $k$ grow).

### Fee Calculation
Each swap charges 0.3%: only 99.7% of `amountIn` participates in the pricing curve. The pool retains the fee, enriching liquidity providers.

### LP Token Minting
- Initial liquidity: $liquidity = \sqrt{amountA \times amountB}$
- Subsequent adds: proportional to contribution at the existing price ratio, using `liquidity = min(amountA * totalLiquidity / reserveA, amountB * totalLiquidity / reserveB)`

## Setup Instructions

### Prerequisites
- Docker and Docker Compose installed
- Git

### Installation

1. Clone the repository:
```bash
git clone https://github.com/saisuryavinay/Automated-Market-Maker.git
cd Automated-Market-Maker
```

2. Start Docker environment:
```bash
docker-compose up -d
```

3. Compile contracts:
```bash
docker-compose exec app npm run compile
```

4. Run tests:
```bash
docker-compose exec app npm test
```

5. Check coverage:
```bash
docker-compose exec app npm run coverage
```

6. Stop Docker:
```bash
docker-compose down
```

## Running Tests Locally (without Docker)
```bash
npm install
npm run compile
npm test
```

## Contract Addresses
_Not deployed yet._

## Known Limitations
- Requires exact ratio for subsequent liquidity adds (simple UX).
- No slippage parameters on swaps.
- Only a single pair supported.

## Security Considerations
- Uses OpenZeppelin SafeERC20 and ReentrancyGuard.
- Input validation on amounts and liquidity balances.
- Reserves tracked explicitly to avoid balance desync.
