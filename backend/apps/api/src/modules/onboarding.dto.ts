import { Transform } from 'class-transformer';
import { hospitalStatuses, type HospitalStatus } from '@lhc/shared/workflow-policy';
import {
  Equals, IsBoolean, IsEmail, IsIn, IsInt, IsObject, IsString, IsUUID,
  Length, Matches, Max, MaxLength, Min, ValidateIf,
} from 'class-validator';

const trim = () => Transform(({ value }) => typeof value === 'string' ? value.trim() : value);
const optional = () => ValidateIf((_object, value) => value !== undefined);
const nullable = () => ValidateIf((_object, value) => value !== undefined && value !== null);
const text = () => Matches(/^[^\u0000-\u001f\u007f]+$/u, { message: 'Text must not contain control characters' });

export class StaffAccountDto {
  @trim() @IsEmail() @MaxLength(254) email!: string;
  @trim() @IsString() @Length(1, 59) @text() firstName!: string;
  @trim() @IsString() @Length(1, 59) @text() lastName!: string;
}

export class HospitalUpdateDto {
  @optional() @trim() @IsString() @Length(2, 120) @text() name?: string;
  @nullable() @trim() @IsString() @Length(1, 80) @text() registrationNumber?: string | null;
  @nullable() @trim() @IsString() @Length(1, 240) @text() addressLine?: string | null;
  @nullable() @trim() @IsString() @Length(1, 120) @text() city?: string | null;
  @nullable() @IsString() @Length(6, 40) phone?: string | null;
  @nullable() @trim() @IsEmail() @MaxLength(254) email?: string | null;
  @optional() @IsBoolean() active?: boolean;
}

export class HospitalCreateDto extends HospitalUpdateDto {
  @optional() @Matches(/^[a-z][a-z0-9-]{1,31}$/) code?: string;
  @trim() @IsEmail() @MaxLength(254) adminEmail!: string;
  @trim() @IsString() @Length(1, 59) @text() adminFirstName!: string;
  @trim() @IsString() @Length(1, 59) @text() adminLastName!: string;
}

export class HospitalLifecycleDto {
  @IsIn(hospitalStatuses.slice(1)) status!: Exclude<HospitalStatus, 'PENDING'>;
}

export class ActivateAccountDto {
  @Matches(/^[A-Za-z0-9_-]{43}$/) token!: string;
  @IsString() @Length(12, 128) password!: string;
}

export class PatientIdentityDto {
  @optional() @IsString() @Length(1, 32) nic?: string;
  @trim() @IsString() @Length(1, 120) @text() givenName!: string;
  @trim() @IsString() @Length(1, 120) @text() familyName!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) dateOfBirth!: string;
  @IsString() @Length(6, 40) phone!: string;
}

export class RegisterPatientDto extends PatientIdentityDto {
  @optional() @IsString() @Length(1, 32) alternateNic?: string;
  @Equals(true) identityVerified!: boolean;
  @optional() @trim() @IsEmail() @MaxLength(254) email?: string;
  @optional() @IsIn(['female', 'male', 'other', 'unknown']) gender?: string;
  @optional() @trim() @IsString() @Length(1, 240) @text() addressLine?: string;
  @optional() @IsUUID() existingPatientId?: string;
  @optional() @Matches(/^[a-f0-9]{64}$/) reviewKey?: string;
  @optional() @IsIn(['SHARED_CONTACT', 'DIFFERENT_VERIFIED_IDENTITY']) distinctReason?: string;
}

export class NicLookupDto {
  @IsString() @Length(1, 32) nic!: string;
}

export class VerifyNicDto extends NicLookupDto {
  @Equals(true) identityVerified!: boolean;
  @optional() @IsString() @Length(1, 32) alternateNic?: string;
  @optional() @Matches(/^\d{4}-\d{2}-\d{2}$/) dateOfBirth?: string;
}

export class UpdateRecordDto {
  @IsInt() @Min(1) @Max(2147483646) expectedVersion!: number;
  @IsObject() resource!: Record<string, unknown>;
}
