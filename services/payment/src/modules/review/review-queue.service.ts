import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  PaginatedResponse,
  PaginationQueryDto,
  encryptId,
} from '@moviebooking/common';
import { Payment, RefundStatus } from '@moviebooking/database';
import { RefundReviewItem } from './dto/refund-review-item.dto';

/** Payments that took money for a booking that was not confirmed, oldest first. */
@Injectable()
export class ReviewQueueService {
  constructor(
    @InjectRepository(Payment)
    private readonly payments: Repository<Payment>,
  ) {}

  async list(
    query: PaginationQueryDto,
  ): Promise<PaginatedResponse<RefundReviewItem>> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;

    const [rows, total] = await this.payments.findAndCount({
      where: { refundStatus: RefundStatus.REQUIRED },
      order: { paidAt: 'ASC', id: 'ASC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });

    return new PaginatedResponse(
      rows.map((p) => ({
        id: encryptId(p.id),
        bookingRef: p.bookingRef,
        provider: p.provider,
        providerSessionId: p.providerSessionId,
        amountCents: p.amountCents,
        currency: p.currency,
        refundStatus: RefundStatus.REQUIRED,
        reviewReason: p.reviewReason,
        paidAt: p.paidAt?.toISOString() ?? null,
        createdAt: p.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    );
  }
}
