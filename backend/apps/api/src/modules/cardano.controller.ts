import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsString, Matches } from 'class-validator';
import { CARDANO_HASH, PreprodProviderError } from '@lhc/shared/cardano-verification';
import { AuthenticatedRequest, JwtGuard } from '../security/jwt.guard';
import { CardanoService } from './cardano.service';

class PrepareCardanoBatchDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(40)
  @IsString({ each: true }) @Matches(/^(?:[a-f0-9]{2}){1,2048}$/i, { each: true })
  utxos!: string[];
}

class SubmitCardanoBatchDto {
  @IsString() @Matches(/^(?:[a-f0-9]{2}){1,2048}$/i)
  witness!: string;
}

@ApiTags('cardano') @ApiBearerAuth() @UseGuards(JwtGuard, ThrottlerGuard)
@Controller({ path: 'admin/cardano/batches', version: '1' })
export class CardanoController {
  constructor(private readonly cardano: CardanoService) {}

  @Get()
  list(@Req() request: AuthenticatedRequest, @Query('limit') limit?: string, @Query('cursor') cursor?: string) {
    return this.cardano.list(request.principal, limit, cursor);
  }

  @Post(':root/prepare') @Throttle({ default: { limit: 6, ttl: 60_000 } })
  prepare(@Req() request: AuthenticatedRequest, @Param('root') root: string, @Body() dto: PrepareCardanoBatchDto) {
    return this.onPreprod(root, () => this.cardano.prepare(request.principal, root, dto.utxos));
  }

  @Post(':root/submit') @Throttle({ default: { limit: 10, ttl: 60_000 } })
  submit(@Req() request: AuthenticatedRequest, @Param('root') root: string, @Body() dto: SubmitCardanoBatchDto) {
    return this.onPreprod(root, () => this.cardano.submit(request.principal, root, dto.witness));
  }

  private async onPreprod<T>(root: string, action: () => Promise<T>): Promise<T> {
    if (!CARDANO_HASH.test(root)) throw new BadRequestException('Invalid Cardano batch root');
    try { return await action(); }
    catch (error) {
      if (error instanceof PreprodProviderError) throw new ServiceUnavailableException('Cardano Preprod provider is temporarily unavailable');
      throw error;
    }
  }
}
