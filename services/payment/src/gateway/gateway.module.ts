import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { PAYMENT_CONFIG, readPaymentConfig } from '../config/payment.config';
import { MockPaymentGateway } from './mock-payment.gateway';
import { PAYMENT_GATEWAY } from './payment-gateway';

/**
 * Provides the payment settings and the gateway they select. Only the mock exists
 * today; readPaymentConfig refuses any other provider, so the choice is made here
 * once a Stripe gateway is added.
 */
@Global()
@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: PAYMENT_CONFIG,
      inject: [ConfigService],
      useFactory: readPaymentConfig,
    },
    { provide: PAYMENT_GATEWAY, useClass: MockPaymentGateway },
  ],
  exports: [PAYMENT_CONFIG, PAYMENT_GATEWAY],
})
export class GatewayModule {}
