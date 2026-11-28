import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Payment } from '@moviebooking/database';
import { ReviewQueueController } from './review-queue.controller';
import { ReviewQueueService } from './review-queue.service';

@Module({
  imports: [TypeOrmModule.forFeature([Payment])],
  controllers: [ReviewQueueController],
  providers: [ReviewQueueService],
})
export class ReviewModule {}
