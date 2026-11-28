import {
  Controller,
  HttpCode,
  Post,
  RawBodyRequest,
  Req,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { WebhookResult, WebhookService } from './webhook.service';

@ApiTags('Webhooks')
@Controller('payments')
export class WebhooksController {
  constructor(private readonly webhookService: WebhookService) {}

  /**
   * Called by the payment provider, not by browsers. The signature over the raw
   * body is the only authentication, so the body must reach the handler unparsed
   * (the service starts with rawBody enabled).
   */
  @Post('webhook')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Payment provider webhook',
    description:
      'Verifies the Stripe-Signature header, then applies the event once. A repeated event returns 200 and changes nothing.',
  })
  @ApiHeader({ name: 'Stripe-Signature', required: true })
  @ApiResponse({ status: 200, description: 'Event received' })
  @ApiResponse({
    status: 400,
    description: 'Signature missing, wrong or too old, or body not an event',
  })
  @ApiResponse({
    status: 503,
    description: 'Booking service unavailable; the provider should retry',
  })
  handle(@Req() req: RawBodyRequest<Request>): Promise<WebhookResult> {
    return this.webhookService.handle(req.rawBody, req.headers);
  }
}
