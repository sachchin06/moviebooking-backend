import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DevModule } from '@moviebooking/common';
import {
  Payment,
  PaymentEvent,
  createSqlServerOptions,
} from '@moviebooking/database';
import { GatewayModule } from './gateway/gateway.module';
import { AuthModule } from './modules/auth/auth.module';
import { CheckoutModule } from './modules/checkout/checkout.module';
import { MockCheckoutModule } from './modules/mock-checkout/mock-checkout.module';
import { ReviewModule } from './modules/review/review.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';

// The mock checkout page exists only outside production; readPaymentConfig also
// refuses the mock provider in production.
const devModules =
  process.env.NODE_ENV !== 'production' ? [DevModule, MockCheckoutModule] : [];

/** Root module for Payment Service. */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../../.env', '.env'],
    }),

    // Database — Payment Service owns: payments, payment_events
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) =>
        createSqlServerOptions((key) => configService.get<string>(key), {
          entities: [Payment, PaymentEvent],
        }),
    }),

    // Payment settings and the provider gateway (global)
    GatewayModule,

    AuthModule,
    CheckoutModule,
    WebhooksModule,
    ReviewModule,

    ...devModules,
  ],
})
export class AppModule {}
