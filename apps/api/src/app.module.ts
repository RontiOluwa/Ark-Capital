import { Module } from '@nestjs/common';
import { TransactionsModule } from './transactions/transactions.module';
import { WorkspaceModule } from './workspace/workspace.module';
import { MonitoringModule } from './monitoring/monitoring.module';
import { NotificationsModule } from './notifications/notifications.module';
import { FinanceModule } from './finance/finance.module';
import { InvitationsModule } from './invitations/invitations.module';
import { ProfitModule } from './profit/profit.module';
import { MarketModule } from './market/market.module';

@Module({ imports: [TransactionsModule, WorkspaceModule, MonitoringModule, NotificationsModule, FinanceModule, MarketModule, InvitationsModule, ProfitModule] })
export class AppModule {}
