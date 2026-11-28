import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Payment, PaymentEvent } from '@moviebooking/database';
import { BookingClientModule } from '../../clients/booking-client.module';
import { WebhooksController } from './webhooks.controller';
import { WebhookService } from './webhook.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Payment, PaymentEvent]),
    BookingClientModule,
  ],
  controllers: [WebhooksController],
  providers: [WebhookService],
  exports: [WebhookService],
})
export class WebhooksModule {}
