import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';

const STATUSES = ['pending_admission', 'active', 'on_hold', 'discharged', 'deceased'] as const;

export class CreatePatientDto {
  @IsOptional()
  @IsString()
  @MaxLength(50)
  mrn?: string;

  @IsString()
  @MaxLength(100)
  firstName!: string;

  @IsString()
  @MaxLength(100)
  lastName!: string;

  @IsDateString()
  dateOfBirth!: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  gender?: string;

  /** Encrypted on write; only ever read back as a masked last-four. */
  @IsOptional()
  @IsString()
  @MaxLength(11)
  ssn?: string;

  @IsOptional() @IsString() @MaxLength(20) phoneHome?: string;
  @IsOptional() @IsString() @MaxLength(20) phoneCell?: string;
  @IsOptional() @IsEmail() @MaxLength(255) email?: string;

  @IsOptional() @IsString() @MaxLength(255) addressLine1?: string;
  @IsOptional() @IsString() @MaxLength(255) addressLine2?: string;
  @IsOptional() @IsString() @MaxLength(100) city?: string;
  @IsOptional() @IsString() @Length(2, 2) state?: string;
  @IsOptional() @IsString() @MaxLength(10) zip?: string;

  /** Geocoded home location - the anchor for EVV geo-fence checks. */
  @IsOptional() @IsLatitude() latitude?: number;
  @IsOptional() @IsLongitude() longitude?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(50)
  @Max(2000)
  geoFenceRadiusMeters?: number;

  @IsOptional() @IsString() @MaxLength(200) emergencyContactName?: string;
  @IsOptional() @IsString() @MaxLength(20) emergencyContactPhone?: string;
  @IsOptional() @IsString() @MaxLength(50) emergencyContactRelation?: string;

  @IsOptional() @IsUUID() primaryPhysicianId?: string;
  @IsOptional() @IsUUID() payerPrimaryId?: string;
  @IsOptional() @IsString() @MaxLength(50) insuranceMemberId?: string;
  @IsOptional() @IsString() @MaxLength(20) medicareBeneficiaryId?: string;
  @IsOptional() @IsString() @MaxLength(20) medicaidId?: string;

  @IsOptional() @IsDateString() admissionDate?: string;

  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];
}

export class UpdatePatientDto {
  @IsOptional() @IsString() @MaxLength(100) firstName?: string;
  @IsOptional() @IsString() @MaxLength(100) lastName?: string;
  @IsOptional() @IsDateString() dateOfBirth?: string;
  @IsOptional() @IsString() @MaxLength(11) ssn?: string;
  @IsOptional() @IsString() @MaxLength(20) phoneHome?: string;
  @IsOptional() @IsString() @MaxLength(20) phoneCell?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @MaxLength(255) addressLine1?: string;
  @IsOptional() @IsString() @MaxLength(100) city?: string;
  @IsOptional() @IsString() @Length(2, 2) state?: string;
  @IsOptional() @IsString() @MaxLength(10) zip?: string;
  @IsOptional() @IsLatitude() latitude?: number;
  @IsOptional() @IsLongitude() longitude?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(50) @Max(2000) geoFenceRadiusMeters?: number;
  @IsOptional() @IsUUID() primaryPhysicianId?: string;
  @IsOptional() @IsUUID() payerPrimaryId?: string;
  @IsOptional() @IsString() @MaxLength(50) insuranceMemberId?: string;
  @IsOptional() @IsDateString() admissionDate?: string;
  @IsOptional() @IsDateString() dischargeDate?: string;
  @IsOptional() @IsIn(STATUSES) status?: (typeof STATUSES)[number];
}

export class ListPatientsDto extends PaginationDto {
  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}
