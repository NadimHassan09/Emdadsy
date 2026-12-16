import { Module } from '@nestjs/common';

import { PdfModule } from '../../pdf/pdf.module';
import { FinalContractsController } from './final-contracts.controller';
import { FinalContractsService } from './final-contracts.service';

@Module({
  // PdfModule: editing a contract re-renders the PDFs it already has.
  imports: [PdfModule],
  controllers: [FinalContractsController],
  providers: [FinalContractsService],
  exports: [FinalContractsService],
})
export class FinalContractsModule {}
