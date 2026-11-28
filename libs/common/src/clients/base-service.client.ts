import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { AxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';
import { ErrorKey } from '../constants/error-codes.constant';
import { AppException } from '../exceptions/app.exception';

/** Statuses that are the other service's decision, passed on with its message. */
const PASSED_THROUGH: Record<number, ErrorKey> = {
  409: 'CONFLICT',
  422: 'BUSINESS_RULE_VIOLATION',
};

/**
 * Base class for service-to-service HTTP clients. One error rule for every service:
 * - 404 from the other service is a real answer ("does not exist") → returns null
 * - 409 or 422 is a real answer too ("not allowed in this state") → rethrown as the
 *   same status with the other service's message
 * - anything else (timeout, connection refused, 5xx, 401, 400, ...) → throws
 *   SERVICE_UNAVAILABLE (503)
 *
 * Callers can therefore trust a null, and never act on half-known data because an
 * outage was mistaken for "not found".
 */
@Injectable()
export abstract class BaseServiceClient {
  protected readonly logger: Logger;

  constructor(
    protected readonly httpService: HttpService,
    serviceName: string,
  ) {
    this.logger = new Logger(serviceName);
  }

  /** GET: the response body, null on 404, SERVICE_UNAVAILABLE on any other failure. */
  protected get<T>(path: string): Promise<T | null> {
    return this.request<T>('get', path);
  }

  /** POST: the response body, null on 404, SERVICE_UNAVAILABLE on any other failure. */
  protected post<T>(path: string, body: object): Promise<T | null> {
    return this.request<T>('post', path, body);
  }

  private async request<T>(
    method: 'get' | 'post',
    path: string,
    body?: object,
  ): Promise<T | null> {
    try {
      const response =
        method === 'get'
          ? await firstValueFrom(this.httpService.get<T>(path))
          : await firstValueFrom(this.httpService.post<T>(path, body ?? {}));
      return response.data;
    } catch (error) {
      const response = (error as AxiosError).response;
      const status = response?.status;

      if (status === 404) {
        return null;
      }

      const passedThrough = status ? PASSED_THROUGH[status] : undefined;
      if (passedThrough) {
        throw new AppException(passedThrough, remoteMessage(response?.data));
      }

      this.logger.warn(
        `${method.toUpperCase()} ${path} failed${status ? ` with ${status}` : ''}: ${(error as Error).message}`,
      );
      throw new AppException('SERVICE_UNAVAILABLE');
    }
  }
}

/** The error message from a standard error body ({ error: { message } }), if any. */
function remoteMessage(data: unknown): string | undefined {
  const message = (data as { error?: { message?: unknown } } | undefined)?.error
    ?.message;
  return typeof message === 'string' && message.length > 0
    ? message
    : undefined;
}
