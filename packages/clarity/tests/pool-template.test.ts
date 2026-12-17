import { describe, expect, it } from "vitest";
import { Cl, ClarityType } from "@stacks/transactions";
import { generateLiquidityPoolContract } from "../../../apps/launchpad/src/lib/templates/liquidity-pool-contract-template";

// The Launchpad pool template, rendered and deployed in simnet. A pool can't be patched once it's live,
// so its rounding is pinned here: deposits round up, payouts round down, and the leftover stays with LPs.
const accounts = simnet.getAccounts();
const deployer = accounts.get("deployer")!;
const attacker = accounts.get("wallet_1")!;
const POOL = `${deployer}.template-pool`;

const TOKEN = `(define-fungible-token coin)
(define-public (transfer (amount uint) (sender principal) (recipient principal) (memo (optional (buff 34))))
  (begin (asserts! (is-eq tx-sender sender) (err u4)) (ft-transfer? coin amount sender recipient)))
(define-read-only (get-balance (who principal)) (ok (ft-get-balance coin who)))
(ft-mint? coin u1000000000 tx-sender)`;

const balance = (token: string, who: string) => {
  const { result } = simnet.callReadOnlyFn(token, "get-balance", [Cl.principal(who)], deployer);
  if (result.type !== ClarityType.ResponseOk || result.value.type !== ClarityType.UInt) throw new Error(`${token}.get-balance failed`);
  return Number(result.value.value);
};
const send = (token: string, amount: number, to: string) =>
  expect(simnet.callPublicFn(token, "transfer", [Cl.uint(amount), Cl.principal(deployer), Cl.principal(to), Cl.none()], deployer).result).toBeOk(Cl.bool(true));
const quote = (amount: number, opcode: string) =>
  simnet.callReadOnlyFn(POOL, "quote", [Cl.uint(amount), Cl.some(Cl.bufferFromHex(opcode))], deployer).result;
const delta = (dx: number, dy: number, dk: number) => Cl.tuple({ dx: Cl.uint(dx), dy: Cl.uint(dy), dk: Cl.uint(dk) });

/** A template pool where 1 LP token is worth 1.53 token A and 1 token B: the 0.53 is what rounding can skim. */
function deployPool() {
  simnet.setEpoch("3.3"); // the template emits Clarity 4
  simnet.deployContract("pool-token-a", TOKEN, { clarityVersion: 4 }, deployer);
  simnet.deployContract("pool-token-b", TOKEN, { clarityVersion: 4 }, deployer);
  const source = generateLiquidityPoolContract({
    tokenA: `${deployer}.pool-token-a`,
    tokenB: `${deployer}.pool-token-b`,
    tokenAIdentifier: "coin",
    tokenBIdentifier: "coin",
    lpTokenName: "Template Pool",
    lpTokenSymbol: "TPL",
    swapFee: 50000,
    initialLiquidityA: 0,
    initialLiquidityB: 0,
    tokenADecimals: 8,
    tokenBDecimals: 6,
    contractIdentifier: POOL,
    lpTokenIdentifier: "lp",
  }).replaceAll("SP2ZNGJ85ENDY6QRHQ5P2D4FXKGZWCKTB2T0Z55KS", deployer); // the traits live at the simnet deployer
  simnet.deployContract("template-pool", source, { clarityVersion: 4 }, deployer);

  expect(simnet.callPublicFn(POOL, "add-liquidity", [Cl.uint(10000)], deployer).result).toBeOk(delta(10000, 10000, 10000));
  send(`${deployer}.pool-token-a`, 5300, POOL);
  send(`${deployer}.pool-token-a`, 1000000, attacker);
  send(`${deployer}.pool-token-b`, 1000000, attacker);
}

describe("Launchpad pool template: liquidity rounding", () => {
  it("many tiny adds then one big remove never pays the attacker", () => {
    deployPool();
    const a = balance(`${deployer}.pool-token-a`, attacker), b = balance(`${deployer}.pool-token-b`, attacker);

    for (let i = 0; i < 100; i++) expect(simnet.callPublicFn(POOL, "add-liquidity", [Cl.uint(1)], attacker).result.type).toBe(ClarityType.ResponseOk);
    expect(simnet.callPublicFn(POOL, "remove-liquidity", [Cl.uint(100)], attacker).result.type).toBe(ClarityType.ResponseOk);

    expect(balance(`${deployer}.pool-token-a`, attacker)).toBeLessThanOrEqual(a);
    expect(balance(`${deployer}.pool-token-b`, attacker)).toBeLessThanOrEqual(b);
  });

  it("add-liquidity takes the quoted deposit, rounded up", () => {
    deployPool();
    expect(quote(1, "02")).toBeOk(delta(2, 1, 1));
    expect(simnet.callPublicFn(POOL, "add-liquidity", [Cl.uint(1)], attacker).result).toBeOk(delta(2, 1, 1));
  });

  it("remove-liquidity still rounds payouts down", () => {
    deployPool();
    expect(quote(1, "03")).toBeOk(delta(1, 1, 1));
  });
});
