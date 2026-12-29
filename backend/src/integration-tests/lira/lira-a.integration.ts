/** D-160. Member A adds cases here. */
import { lira0Cases } from './lira-0.cases';
import { liraCarrierCases, liraCarrierPriceCases, liraRetiredCarrierCases, liraShippingFormCases } from './lira-a-carrier.cases';
import { liraCreateCases } from './lira-a-create.cases';
import { liraEditCases } from './lira-a-edit.cases';
import { liraCodCases } from './lira-a-cod.cases';
import { liraFeeCases } from './lira-a-fee.cases';
import { liraImportCases } from './lira-a-import.cases';
import { liraApiCases } from './lira-a-api.cases';
import { liraRateApiCases } from './lira-a-rate-api.cases';
import { liraRateCases } from './lira-a-rate.cases';
import { liraSwitchCases } from './lira-a-switch.cases';
import { closeLiraApp } from './lira-app';
import { runLiraSuite } from './lira-harness';

void runLiraSuite('lira-a', [...lira0Cases, ...liraRateCases, ...liraRateApiCases, ...liraSwitchCases, ...liraCreateCases, ...liraEditCases, ...liraFeeCases, ...liraCodCases, ...liraImportCases, ...liraApiCases, ...liraCarrierCases, ...liraShippingFormCases, ...liraCarrierPriceCases, ...liraRetiredCarrierCases], closeLiraApp);
