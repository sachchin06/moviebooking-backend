import { bootstrapService } from '@moviebooking/common';
import { AppModule } from './app.module';

void bootstrapService(AppModule, {
  serviceName: 'Payment Service',
  portEnvKey: 'PAYMENT_SERVICE_PORT',
  defaultPort: 3006,
  implicitConversion: true,
  // Webhook signatures are computed over the exact bytes received.
  rawBody: true,
  swagger: {
    title: 'Payment Service API',
    description: 'Checkout sessions, payment webhooks and refunds to review',
  },
});
