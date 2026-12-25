import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ProfitController } from './profit.controller';

@Module({ imports: [AuthModule], controllers: [ProfitController] })
export class ProfitModule {}
