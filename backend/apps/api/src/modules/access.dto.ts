import { IsArray, ArrayMinSize, ArrayMaxSize, ArrayUnique, IsIn, IsInt, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { ALLOWED_FHIR_TYPES } from '@lhc/shared/authorization';
import { approvalTokenPattern, hex32Pattern, signaturePattern } from '@lhc/shared/midnight-consent';
export class CreateAccessRequestDto {
 @ApiProperty() @IsUUID() patientId!: string;
 @IsOptional() @IsUUID() sourceHospitalId?: string;
 @ApiProperty({ enum:['treatment','follow-up'] }) @IsIn(['treatment','follow-up']) purpose!: string;
 @ApiProperty({ type:[String] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(ALLOWED_FHIR_TYPES.length) @ArrayUnique()
 @IsIn(ALLOWED_FHIR_TYPES, {each:true})
 requestedTypes!: string[];
 @ApiProperty({ minimum:1, maximum:1440 }) @IsInt() @Min(1) @Max(1440) requestedDurationMinutes!: number;
}

export class ReviewConsentLinkDto {
  @Matches(approvalTokenPattern) token!: string;
}

export class ConsentDecisionDto {
  @IsOptional() @Matches(approvalTokenPattern) token?: string;
  @IsOptional() @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER) expiresAt?: number;
  @IsOptional() @Matches(signaturePattern) signature?: string;
}

export class ConsentDeviceDto {
  @Matches(hex32Pattern) publicKey!: string;
  @Matches(signaturePattern) signature!: string;
}
