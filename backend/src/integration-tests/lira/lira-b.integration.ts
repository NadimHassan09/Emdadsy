/** D-160. Member B adds cases here. */
import { closeLiraApp } from './lira-app';
import { liraPartsCases } from './lira-b.cases';
import { runLiraSuite } from './lira-harness';

void runLiraSuite('lira-b', [...liraPartsCases], closeLiraApp);
