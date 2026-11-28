import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsString, Matches } from 'class-validator';

export class StartCheckoutDto {
  @ApiProperty({ description: 'Booking reference', example: 'K7QX2M9PRT' })
  @IsString()
  @IsNotEmpty()
  @Matches(/^[A-Za-z0-9]{1,32}$/, {
    message: 'bookingRef must be letters and digits only',
  })
  bookingRef: string;

  @ApiProperty({
    description: 'Email address the booking was made with',
    example: 'guest@example.com',
  })
  @IsEmail({}, { message: 'Valid email address is required' })
  @IsNotEmpty()
  email: string;
}

export class CheckoutResponse {
  @ApiProperty({ example: 'K7QX2M9PRT' })
  bookingRef: string;

  @ApiProperty({ description: 'Send the guest here to pay' })
  checkoutUrl: string;

  @ApiProperty({ example: 2500, description: 'Amount in minor units' })
  amountCents: number;

  @ApiProperty({ example: 'GBP' })
  currency: string;

  @ApiProperty({
    description: 'When the session closes if not paid (ISO 8601)',
  })
  expiresAt: string;
}
