import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { ActivateAccountDto } from './onboarding.dto';
import { OnboardingService } from './onboarding.service';

@UseGuards(ThrottlerGuard)
@Controller({ path: 'account-setup', version: '1' })
export class AccountSetupController {
  constructor(private readonly service: OnboardingService) {}

  @Post()
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  activate(@Body() body: ActivateAccountDto) {
    return this.service.activate(body);
  }
}
