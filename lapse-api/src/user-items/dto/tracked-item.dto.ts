import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { OmitType, PartialType } from '@nestjs/mapped-types';

export class EventDetailsDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) startDate!: string;
  @IsOptional() @Matches(/^\d{2}:\d{2}$/) startTime?: string | null;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) endDate?: string | null;
  @IsOptional() @Matches(/^\d{2}:\d{2}$/) endTime?: string | null;
  @IsBoolean() allDay!: boolean;
  @IsString() @MaxLength(100) timezone!: string;
  @IsOptional() @Matches(/^\d{2}:\d{2}$/) reminderTime?: string | null;
  @IsOptional() @IsIn(['EARLIER', 'LATER']) foldPolicy?: 'EARLIER' | 'LATER';
  @IsOptional() @IsString() @MaxLength(255) location?: string | null;
  @IsOptional() @IsString() @MaxLength(2048) meetingUrl?: string | null;
}
export class CreateTrackedItemDto {
  @IsIn(['EXPIRATION', 'EVENT']) itemKind!: 'EXPIRATION' | 'EVENT';
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  miId?: number;
  @ValidateIf((o: CreateTrackedItemDto) => o.miId == null)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  mcId?: number;
  @IsOptional() @IsString() @MaxLength(100) itemName?: string;
  @IsOptional() @IsIn(['ONCE', 'RECURRING', 'NEVER']) expiryType?:
    'ONCE' | 'RECURRING' | 'NEVER';
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) expiryDate?: string;
  @IsOptional() @IsIn(['AUTOMATIC', 'MANUAL']) renewalMode?:
    'AUTOMATIC' | 'MANUAL';
  @IsOptional() @IsIn(['ONCE', 'RECURRING']) repeatMode?: 'ONCE' | 'RECURRING';
  @IsOptional() @IsInt() @Min(0) @Max(999) recurrenceYears?: number;
  @IsOptional() @IsInt() @Min(0) @Max(999) recurrenceMonths?: number;
  @IsOptional() @IsInt() @Min(0) @Max(999) recurrenceDays?: number;
  @IsOptional()
  @ValidateNested()
  @Type(() => EventDetailsDto)
  event?: EventDetailsDto;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string | null;
  @IsOptional() @IsString() @MaxLength(300) notificationMessage?: string | null;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsInt({ each: true })
  reminderTimes?: number[];
}
export class UpdateTrackedItemDto extends PartialType(
  OmitType(CreateTrackedItemDto, ['reminderTimes'] as const),
) {
  @IsOptional() @IsInt() @Min(1) expectedVersion?: number;
  @IsOptional() @IsBoolean() resetConfirmation?: boolean;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) expectedRenewedThrough?: string;
}
export class TrackedQueryDto {
  @IsOptional() @IsIn(['ALL', 'EXPIRATION', 'EVENT']) kind:
    'ALL' | 'EXPIRATION' | 'EVENT' = 'ALL';
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) categoryId?: number;
  @IsOptional()
  @IsIn([
    'UPCOMING',
    'ONGOING',
    'ENDED',
    'OVERDUE',
    'DUE_TODAY',
    'EXPIRING_SOON',
    'NO_EXPIRY',
  ])
  status?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) limit = 100;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000) offset = 0;
}
