import { Repository } from 'typeorm';
import { decryptId, initIdCipher } from '@moviebooking/common';
import {
  Payment,
  PaymentProvider,
  PaymentStatus,
  RefundStatus,
} from '@moviebooking/database';
import { ReviewQueueService } from './review-queue.service';

const ROW = {
  id: 41,
  bookingRef: 'REF0000001',
  provider: PaymentProvider.MOCK,
  providerSessionId: 'cs_mock_1',
  status: PaymentStatus.SUCCEEDED,
  amountCents: 2500,
  currency: 'GBP',
  refundStatus: RefundStatus.REQUIRED,
  reviewReason: 'Paid after the payment deadline; the seats were released',
  paidAt: new Date('2030-01-01T10:12:00Z'),
  createdAt: new Date('2030-01-01T10:00:00Z'),
};

describe('ReviewQueueService', () => {
  beforeAll(() => initIdCipher('a'.repeat(64)));

  it('lists payments needing a refund, oldest payment first, with encrypted IDs', async () => {
    const repo = { findAndCount: jest.fn().mockResolvedValue([[ROW], 21]) };
    const service = new ReviewQueueService(
      repo as unknown as Repository<Payment>,
    );

    const page = await service.list({ page: 2, pageSize: 20 });

    expect(repo.findAndCount).toHaveBeenCalledWith({
      where: { refundStatus: RefundStatus.REQUIRED },
      order: { paidAt: 'ASC', id: 'ASC' },
      skip: 20,
      take: 20,
    });
    expect(page.pagination).toEqual({
      page: 2,
      pageSize: 20,
      totalItems: 21,
      totalPages: 2,
    });
    const [item] = page.data;
    expect(decryptId(item.id)).toBe(41);
    expect(item).toEqual({
      id: item.id,
      bookingRef: 'REF0000001',
      provider: 'MOCK',
      providerSessionId: 'cs_mock_1',
      amountCents: 2500,
      currency: 'GBP',
      refundStatus: 'REQUIRED',
      reviewReason: ROW.reviewReason,
      paidAt: '2030-01-01T10:12:00.000Z',
      createdAt: '2030-01-01T10:00:00.000Z',
    });
  });

  it('defaults to the first page of 20 and copes with a missing payment time', async () => {
    const repo = {
      findAndCount: jest
        .fn()
        .mockResolvedValue([[{ ...ROW, paidAt: null }], 1]),
    };
    const service = new ReviewQueueService(
      repo as unknown as Repository<Payment>,
    );

    const page = await service.list({});

    expect(repo.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 20 }),
    );
    expect(page.data[0].paidAt).toBeNull();
  });
});
