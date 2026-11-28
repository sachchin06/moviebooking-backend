import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Payment } from '@moviebooking/database';
import { WebhooksModule } from '../webhooks/webhooks.module';
import { MockCheckoutController } from './mock-checkout.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Payment]), WebhooksModule],
  controllers: [MockCheckoutController],
})
export class MockCheckoutModule {}
