import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  JwtAuthGuard,
  PaginatedResponse,
  PaginationQueryDto,
  Roles,
  RolesGuard,
  ROLES,
} from '@moviebooking/common';
import { RefundReviewItem } from './dto/refund-review-item.dto';
import { ReviewQueueService } from './review-queue.service';

@ApiTags('Refund review')
@Controller('payments')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(ROLES.SUPER_ADMIN)
@ApiBearerAuth()
export class ReviewQueueController {
  constructor(private readonly reviewQueueService: ReviewQueueService) {}

  @Get('review-queue')
  @ApiOperation({
    summary: 'Payments that need a refund',
    description:
      'Money was taken but the booking was not confirmed: paid after the deadline, booking expired or failed, or paid twice.',
  })
  @ApiResponse({ status: 200, type: [RefundReviewItem] })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Super admins only' })
  list(
    @Query() query: PaginationQueryDto,
  ): Promise<PaginatedResponse<RefundReviewItem>> {
    return this.reviewQueueService.list(query);
  }
}
