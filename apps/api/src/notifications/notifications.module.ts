import { Module } from '@nestjs/common';
import { TransactionEmailWorker } from './transaction-email.worker';

@Module({ providers: [TransactionEmailWorker] })
export class NotificationsModule {}
