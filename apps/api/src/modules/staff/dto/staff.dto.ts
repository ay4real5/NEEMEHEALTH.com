import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';

const DISCIPLINES = ['RN', 'LPN', 'PT', 'OT', 'ST', 'HHA', 'MSW', 'CNA'] as const;
const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'per_diem', 'contract'] as const;

export class CreateStaffDto {
  /** The user account this clinical profile belongs to. */
  @IsUUID()
  userId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  employeeId?: string;

  @IsIn(DISCIPLINES)
  discipline!: (typeof DISCIPLINES)[number];

  @IsOptional()
  @IsDateString()
  hireDate?: string;

  @IsOptional()
  @IsIn(EMPLOYMENT_TYPES)
  employmentType?: (typeof EMPLOYMENT_TYPES)[number];

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  hourlyRate?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  perVisitRate?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  overtimeRate?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  mileageRate?: number;

  /** Encrypted at rest; needed only for payroll export. */
  @IsOptional()
  @IsString()
  @MaxLength(11)
  ssn?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  addressLine1?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @IsOptional()
  @IsString()
  @Length(2, 2)
  state?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  zip?: string;

  /** Zip codes this clinician covers; empty means no geographic restriction. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  serviceAreaZipCodes?: string[];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  maxPatients?: number;

  /** Competencies the conflict detector matches against a visit's needs. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  skills?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  languages?: string[];
}

export class UpdateStaffDto {
  @IsOptional() @IsString() @MaxLength(50) employeeId?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) hourlyRate?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) perVisitRate?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) overtimeRate?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) mileageRate?: number;
  @IsOptional() @IsString() @MaxLength(11) ssn?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) serviceAreaZipCodes?: string[];
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) maxPatients?: number;
  @IsOptional() @IsArray() @IsString({ each: true }) skills?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) languages?: string[];
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsDateString() terminationDate?: string;
}

export class ListStaffDto extends PaginationDto {
  @IsOptional()
  @IsIn(DISCIPLINES)
  discipline?: (typeof DISCIPLINES)[number];

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  activeOnly?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class CreateCredentialDto {
  @IsString()
  @MaxLength(100)
  credentialType!: string;

  @IsString()
  @MaxLength(255)
  credentialName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  credentialNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  issuingAuthority?: string;

  @IsOptional()
  @IsDateString()
  issueDate?: string;

  @IsOptional()
  @IsDateString()
  expiryDate?: string;

  /** Lead time on the expiry warning; longer for anything slow to renew. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  alertDaysBefore?: number;

  @IsOptional()
  @IsUUID()
  documentId?: string;
}
