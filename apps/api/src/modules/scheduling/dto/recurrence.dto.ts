import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export class CreateRecurrenceDto {
  @IsUUID()
  patientId!: string;

  @IsOptional()
  @IsUUID()
  staffId?: string;

  @IsString()
  visitType!: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  serviceCode?: string;

  @IsIn(['daily', 'weekly', 'biweekly', 'monthly'])
  frequency!: 'daily' | 'weekly' | 'biweekly' | 'monthly';

  /** 0 = Sunday ... 6 = Saturday. */
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  daysOfWeek!: number[];

  @Matches(TIME_PATTERN)
  startTime!: string;

  @Matches(TIME_PATTERN)
  endTime!: string;

  @IsDateString()
  startDate!: string;

  /** Omit for an open-ended rule; visits generate on a rolling horizon. */
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  maxOccurrences?: number;
}
