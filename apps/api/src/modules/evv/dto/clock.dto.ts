import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class GeoPointDto {
  @IsLatitude()
  latitude!: number;

  @IsLongitude()
  longitude!: number;
}

export class ClockInDto {
  @IsUUID()
  visitId!: string;

  @IsIn(['gps', 'telephony', 'manual', 'fvv'])
  method!: 'gps' | 'telephony' | 'manual' | 'fvv';

  @IsOptional()
  @ValidateNested()
  @Type(() => GeoPointDto)
  location?: GeoPointDto;

  /** Device-reported GPS uncertainty, credited against the geo-fence radius. */
  @IsOptional()
  @IsInt()
  @Min(0)
  accuracyMeters?: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  phoneNumber?: string;

  /**
   * Client-generated. Makes an offline queue replay safe: the same key always
   * resolves to the same EVV record rather than a duplicate clock event.
   */
  @IsString()
  @MaxLength(100)
  idempotencyKey!: string;

  /** When the device captured the event, which may predate the request. */
  @IsOptional()
  @IsDateString()
  capturedAt?: string;
}

export class ClockOutDto extends ClockInDto {
  /** S3 key of an already-uploaded signature image, never the image itself. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  patientSignatureKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  caregiverSignatureKey?: string;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  completedTaskIds?: string[];
}

export class AmendEvvDto {
  @IsOptional()
  @IsDateString()
  clockInTime?: string;

  @IsOptional()
  @IsDateString()
  clockOutTime?: string;

  /** Required: state auditors ask why a recorded time was changed. */
  @IsString()
  @MaxLength(500)
  reason!: string;
}

export class VerifyEvvDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
