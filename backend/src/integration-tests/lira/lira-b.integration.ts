/** D-160. Member B adds cases here. */
import { closeLiraApp } from './lira-app';
import { liraPartsCases } from './lira-b.cases';
import { liraFeesCases } from './lira-b2.cases';
import { liraIssueCases } from './lira-b3.cases';
import { liraSpecialRateCases } from './lira-b4.cases';
import { liraPayEachCases } from './lira-b5.cases';
import { liraTypedAmountsCases } from './lira-b6.cases';
import { liraOrderEditCases } from './lira-b7.cases';
import { liraInboundAndSubscriptionCases } from './lira-b8.cases';
import { liraTotalsCases } from './lira-b9.cases';
import { liraShopCases } from './lira-b10.cases';
import { liraShopOrdersCases } from './lira-b11.cases';
import { liraStaffDollarsCases } from './lira-b12.cases';
import { liraCarrierCostCases } from './lira-b13.cases';
import { liraDashboardCases } from './lira-b14.cases';
import { liraFreeDollarsCases } from './lira-d188.cases';
import { runLiraSuite } from './lira-harness';

void runLiraSuite('lira-b', [...liraPartsCases, ...liraFeesCases, ...liraIssueCases, ...liraSpecialRateCases, ...liraPayEachCases, ...liraTypedAmountsCases, ...liraOrderEditCases, ...liraInboundAndSubscriptionCases, ...liraTotalsCases, ...liraShopCases, ...liraShopOrdersCases, ...liraStaffDollarsCases, ...liraCarrierCostCases, ...liraDashboardCases, ...liraFreeDollarsCases], closeLiraApp);
