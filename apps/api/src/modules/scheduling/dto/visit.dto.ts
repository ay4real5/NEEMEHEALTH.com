import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const VISIT_TYPES = [
  'skilled_nursing',
  'physical_therapy',
  'occupational_therapy',
  'speech_therapy',
  'home_health_aide',
  'medical_social_work',
  'evaluation',
  'supervisory',
] as const;

export class CreateVisitDto {
  @IsUUID()
  patientId!: string;

  /** Omitted for an unassigned visit that will be broadcast as an open shift. */
  @IsOptional()
  @IsUUID()
  staffId?: string;

  @IsOptional()
  @IsUUID()
  authorizationId?: string;

  @IsIn(VISIT_TYPES)
  visitType!: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  serviceCode?: string;

  @IsDateString()
  scheduledDate!: string;

  /** Wall-clock `HH:mm` in the agency timezone. */
  @Matches(TIME_PATTERN, { message: 'scheduledStart must be HH:mm.' })
  scheduledStart!: string;

  @Matches(TIME_PATTERN, { message: 'scheduledEnd must be HH:mm.' })
  scheduledEnd!: string;

  @IsOptional()
  @IsIn(['low', 'normal', 'high', 'urgent'])
  priority?: 'low' | 'normal' | 'high' | 'urgent';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  tasks?: string[];

  /**
   * Supplying a reason schedules through a blocking conflict. It is stored on
   * the visit, so the justification survives with the record.
   */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  overrideReason?: string;
}

export class UpdateVisitDto {
  @IsOptional()
  @IsUUID()
  staffId?: string | null;

  @IsOptional()
  @IsDateString()
  scheduledDate?: string;

  @IsOptional()
  @Matches(TIME_PATTERN)
  scheduledStart?: string;

  @IsOptional()
  @Matches(TIME_PATTERN)
  scheduledEnd?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  serviceCode?: string;

  @IsOptional()
  @IsIn(['low', 'normal', 'high', 'urgent'])
  priority?: 'low' | 'normal' | 'high' | 'urgent';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class CancelVisitDto {
  @IsString()
  @MaxLength(500)
  reason!: string;
}

export class ListVisitsDto extends PaginationDto {
  @IsOptional()
  @IsUUID()
  patientId?: string;

  @IsOptional()
  @IsUUID()
  staffId?: string;

  @IsOptional()
  @IsIn(['scheduled', 'in_progress', 'completed', 'missed', 'cancelled', 'rescheduled'])
  status?: 'scheduled' | 'in_progress' | 'completed' | 'missed' | 'cancelled' | 'rescheduled';

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  unassigned?: boolean;
}
