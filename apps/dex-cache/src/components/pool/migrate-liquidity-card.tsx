"use client";

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { request } from '@stacks/connect';
import { Pc, uintCV } from '@stacks/transactions';
import { toast } from 'sonner';
import { ArrowRight, Loader2 } from 'lucide-react';
import { TokenCacheData } from '@repo/tokens';
import { useApp } from '@/lib/context/app-context';
import { getMigrationWithdrawal, getMigrationDeposit } from '@/app/actions';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ClientDisplayVault } from './vault-detail-client';

type Contract = `${string}.${string}`;
type Step = 'idle' | 'withdrawing' | 'confirming' | 'depositing' | 'done';

// Moves a wallet's whole position from an old pool to its v2: one click, two wallet prompts.
// The v2 keeps the old pool's LP token name, so `to.identifier` names the LP token of both.
interface MigrateLiquidityCardProps {
    from: string;
    to: ClientDisplayVault;
    onNewPool: boolean; // shown on the v2 page, or on the old pool's page
}

const sends = (who: string, token: TokenCacheData, amount: number) => {
    const pc = Pc.principal(who).willSendLte(amount);
    return token.contractId === '.stx' ? pc.ustx() : pc.ft(token.contractId as Contract, token.identifier!);
};
const atLeast = (who: string, token: TokenCacheData, amount: number) => {
    const pc = Pc.principal(who).willSendGte(amount);
    return token.contractId === '.stx' ? pc.ustx() : pc.ft(token.contractId as Contract, token.identifier!);
};
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export function MigrateLiquidityCard({ from, to, onNewPool }: MigrateLiquidityCardProps) {
    const { walletState } = useApp();
    const [lp, setLp] = useState(0);
    const [step, setStep] = useState<Step>('idle');
    const address = walletState.connected ? walletState.address : undefined;

    useEffect(() => {
        setLp(0);
        if (!address) return;
        getMigrationWithdrawal(from, address)
            .then(w => setLp(w.lp))
            .catch(error => console.error(`Could not read ${from} LP for ${address}:`, error));
    }, [from, address]);

    if (!address || (lp === 0 && step !== 'done')) return null;

    const migrate = async () => {
        let withdrawn = false;
        try {
            setStep('withdrawing');
            const w = await getMigrationWithdrawal(from, address);
            if (w.lp === 0) throw new Error('This wallet has no liquidity left in the old pool');
            const withdrawal = await request('stx_callContract', {
                contract: from as Contract,
                functionName: 'remove-liquidity',
                functionArgs: [uintCV(w.lp)],
                network: 'mainnet',
                postConditionMode: 'deny',
                postConditions: [
                    Pc.principal(address).willSendEq(w.lp).ft(from as Contract, to.identifier),
                    // a swap landing first can move the payout a little either way
                    atLeast(from, to.tokenA, Math.floor(w.dx * 0.99)),
                    atLeast(from, to.tokenB, Math.floor(w.dy * 0.99)),
                ],
            });
            if (!withdrawal.txid) throw new Error('The wallet did not return a transaction id');

            setStep('confirming');
            let plan = await getMigrationDeposit(to.contractId, withdrawal.txid);
            while (!plan) {
                await wait(4000);
                plan = await getMigrationDeposit(to.contractId, withdrawal.txid);
            }
            withdrawn = true;
            if (plan.deposit.dk === 0) throw new Error('The withdrawal is too small to deposit into the new pool');

            setStep('depositing');
            const deposit = await request('stx_callContract', {
                contract: to.contractId as Contract,
                functionName: 'add-liquidity',
                functionArgs: [uintCV(plan.deposit.dk)],
                network: 'mainnet',
                postConditionMode: 'deny',
                // never more than the withdrawal paid out
                postConditions: [sends(address, to.tokenA, plan.withdrawn.dx), sends(address, to.tokenB, plan.withdrawn.dy)],
            });
            if (!deposit.txid) throw new Error('The wallet did not return a transaction id');
            toast.success('Liquidity moved to the new pool', { description: `TxID: ${deposit.txid}` });
            setStep('done');
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            toast.error('Migration stopped', {
                description: withdrawn ? `${message}. The withdrawn tokens are in your wallet: deposit them with Invest Now.` : message,
            });
            setStep('idle');
            getMigrationWithdrawal(from, address).then(w => setLp(w.lp)).catch(e => console.error(`Could not re-read ${from} LP:`, e));
        }
    };

    const busy = step === 'withdrawing' || step === 'confirming' || step === 'depositing';
    const label = { idle: 'Move to the new pool', withdrawing: 'Confirm the withdrawal…', confirming: 'Waiting for the withdrawal…', depositing: 'Confirm the deposit…', done: 'Moved' }[step];

    return (
        <Card className="p-5 border border-accent-line bg-accent-soft flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
                <div className="font-semibold">
                    {step === 'done' ? 'Your liquidity is in the new pool' : onNewPool ? 'You still have liquidity in the old version of this pool' : 'This pool has a new version'}
                </div>
                <div className="text-sm text-muted-foreground">
                    {step === 'done'
                        ? 'It earns fees here from now on.'
                        : `Move your ${(lp / 10 ** to.decimals).toLocaleString(undefined, { maximumFractionDigits: 6 })} ${to.symbol} over in one click: your wallet asks twice, once to withdraw and once to deposit.`}
                    {!onNewPool && <> <Link href={`/vaults/${to.contractId}`} className="underline">Open the new pool</Link></>}
                </div>
            </div>
            {step !== 'done' && (
                <Button onClick={migrate} disabled={busy} className="gap-2 shrink-0">
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
                    {label}
                </Button>
            )}
        </Card>
    );
}
