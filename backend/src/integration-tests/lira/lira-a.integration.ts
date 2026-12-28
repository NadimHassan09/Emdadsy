/** D-160. Member A adds cases here. */
import { lira0Cases } from './lira-0.cases';
import { liraRateApiCases } from './lira-a-rate-api.cases';
import { liraRateCases } from './lira-a-rate.cases';
import { liraSwitchCases } from './lira-a-switch.cases';
import { runLiraSuite } from './lira-harness';

void runLiraSuite('lira-a', [...lira0Cases, ...liraRateCases, ...liraRateApiCases, ...liraSwitchCases]);
