import { Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { throwError } from '@moviebooking/common';
import { Payment } from '@moviebooking/database';
import { PAYMENT_CONFIG, PaymentConfig } from '../../config/payment.config';
import { createMockEvent } from '../../gateway/mock-payment.gateway';
import { SIGNATURE_HEADER } from '../../gateway/stripe-signature';
import { EVENT_TYPES } from '../../gateway/stripe-event';
import { WebhookService } from '../webhooks/webhook.service';

const ACTIONS = {
  pay: { type: EVENT_TYPES.SESSION_COMPLETED, paymentStatus: 'paid' },
  fail: { type: EVENT_TYPES.ASYNC_PAYMENT_FAILED, paymentStatus: 'unpaid' },
  expire: { type: EVENT_TYPES.SESSION_EXPIRED, paymentStatus: 'unpaid' },
} as const;

type Action = keyof typeof ACTIONS;

/**
 * The mock provider's checkout page, for development only (never registered in
 * production). Each action builds the event Stripe would send, signs it with the
 * webhook secret, and passes it through the same webhook handling, signature check
 * included. The response contains the signed event, so it can be replayed against
 * POST /api/payments/webhook within the signature tolerance.
 */
@ApiTags('Mock checkout (development only)')
@Controller('payments/mock-checkout')
export class MockCheckoutController {
  constructor(
    @InjectRepository(Payment)
    private readonly payments: Repository<Payment>,
    private readonly webhookService: WebhookService,
    @Inject(PAYMENT_CONFIG) private readonly config: PaymentConfig,
  ) {}

  @Get(':sessionId')
  @ApiOperation({ summary: 'Show a mock checkout session' })
  async show(@Param('sessionId') sessionId: string) {
    const payment = await this.findPayment(sessionId);
    const base = `${this.config.publicUrl}/api/payments/mock-checkout/${sessionId}`;
    return {
      sessionId,
      bookingRef: payment.bookingRef,
      amountCents: payment.amountCents,
      currency: payment.currency,
      status: payment.status,
      expiresAt: payment.expiresAt.toISOString(),
      // Where a real checkout page sends the guest back to afterwards.
      returnUrls: {
        success: withRef(this.config.successUrl, payment.bookingRef),
        cancel: withRef(this.config.cancelUrl, payment.bookingRef),
      },
      actions: Object.fromEntries(
        Object.keys(ACTIONS).map((action) => [
          action,
          `POST ${base}/${action}`,
        ]),
      ),
    };
  }

  @Post(':sessionId/:action')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Pay, fail or expire a mock checkout session',
    description: 'action is one of: pay, fail, expire',
  })
  async act(
    @Param('sessionId') sessionId: string,
    @Param('action') action: string,
  ) {
    if (!Object.prototype.hasOwnProperty.call(ACTIONS, action)) {
      throwError('NOT_FOUND', 'Unknown action; use pay, fail or expire');
    }
    const payment = await this.findPayment(sessionId);
    const { type, paymentStatus } = ACTIONS[action as Action];

    const { payload, signature } = createMockEvent(
      type,
      {
        sessionId,
        bookingRef: payment.bookingRef,
        amountCents: payment.amountCents,
        currency: payment.currency,
      },
      paymentStatus,
      this.config.webhookSecret,
    );
    const result = await this.webhookService.handle(Buffer.from(payload), {
      [SIGNATURE_HEADER]: signature,
    });

    return { result, event: JSON.parse(payload), signature };
  }

  private async findPayment(sessionId: string): Promise<Payment> {
    const payment = await this.payments.findOne({
      where: { providerSessionId: sessionId },
    });
    if (!payment) {
      throwError('NOT_FOUND', 'Checkout session not found');
    }
    return payment;
  }
}

function withRef(url: string, bookingRef: string): string {
  return url.replace(/{BOOKING_REF}/g, encodeURIComponent(bookingRef));
}
