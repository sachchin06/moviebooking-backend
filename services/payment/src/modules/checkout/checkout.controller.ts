import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CheckoutService } from './checkout.service';
import { CheckoutResponse, StartCheckoutDto } from './dto/start-checkout.dto';

@ApiTags('Checkout')
@Controller('payments')
export class CheckoutController {
  constructor(private readonly checkoutService: CheckoutService) {}

  @Post('checkout')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Start paying for a booking',
    description:
      'Moves the booking to PAYMENT_PENDING and returns a checkout URL. Asking again while the session is open returns the same session.',
  })
  @ApiResponse({ status: 200, type: CheckoutResponse })
  @ApiResponse({
    status: 400,
    description: 'Booking reference or email invalid',
  })
  @ApiResponse({
    status: 404,
    description: 'Booking not found, or email does not match',
  })
  @ApiResponse({
    status: 422,
    description: 'Booking cannot be paid (expired, failed, already confirmed)',
  })
  @ApiResponse({ status: 503, description: 'Booking service unavailable' })
  startCheckout(@Body() dto: StartCheckoutDto): Promise<CheckoutResponse> {
    return this.checkoutService.startCheckout(dto);
  }
}
