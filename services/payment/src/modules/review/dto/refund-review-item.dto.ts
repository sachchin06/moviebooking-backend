import { ApiProperty } from '@nestjs/swagger';

export class RefundReviewItem {
  @ApiProperty({ description: 'Encrypted payment ID' })
  id: string;

  @ApiProperty({ example: 'K7QX2M9PRT' })
  bookingRef: string;

  @ApiProperty({ example: 'MOCK' })
  provider: string;

  @ApiProperty({ description: 'Checkout session ID at the provider' })
  providerSessionId: string;

  @ApiProperty({ example: 2500 })
  amountCents: number;

  @ApiProperty({ example: 'GBP' })
  currency: string;

  @ApiProperty({ example: 'REQUIRED' })
  refundStatus: string;

  @ApiProperty({
    example: 'Paid after the payment deadline; the seats were released',
    nullable: true,
  })
  reviewReason: string | null;

  @ApiProperty({ nullable: true })
  paidAt: string | null;

  @ApiProperty()
  createdAt: string;
}
