import { HttpService } from '@nestjs/axios';
import { AxiosResponse } from 'axios';
import { of } from 'rxjs';
import { BookingClient } from './booking.client';

function build() {
  const respond = () => of({ data: { ok: true } } as AxiosResponse);
  const http = { get: jest.fn(respond), post: jest.fn(respond) };
  return {
    client: new BookingClient(http as unknown as HttpService),
    http,
  };
}

describe('BookingClient', () => {
  it('reads a booking from the internal endpoint', async () => {
    const { client, http } = build();
    await client.getBooking('REF0000001');
    expect(http.get).toHaveBeenCalledWith('/api/internal/bookings/REF0000001');
  });

  it.each([
    ['markPaymentPending', 'mark-payment-pending'],
    ['confirm', 'confirm'],
    ['fail', 'fail'],
  ] as const)('%s posts to /%s', async (method, path) => {
    const { client, http } = build();
    await client[method]('REF0000001');
    expect(http.post).toHaveBeenCalledWith(
      `/api/internal/bookings/REF0000001/${path}`,
      {},
    );
  });

  it('encodes the reference, so it cannot change the path', async () => {
    const { client, http } = build();
    await client.confirm('../shows/1?x=');
    expect(http.post).toHaveBeenCalledWith(
      '/api/internal/bookings/..%2Fshows%2F1%3Fx%3D/confirm',
      {},
    );
  });
});
