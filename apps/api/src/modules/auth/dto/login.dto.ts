import { IsEmail, IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator';

export class LoginDto {
  @IsEmail({}, { message: 'A valid email address is required.' })
  @MaxLength(255)
  email!: string;

  @IsString()
  @MaxLength(128)
  password!: string;

  /** Required only once the account has 2FA enabled. */
  @IsOptional()
  @IsString()
  @Length(6, 6)
  totpCode?: string;

  /**
   * Which application is signing in. The server checks the role against this,
   * so a caregiver token cannot be minted from the admin dashboard.
   */
  @IsOptional()
  @IsIn(['web', 'mobile', 'portal'])
  surface?: 'web' | 'mobile' | 'portal';
}
