import { Controller, Get } from '@nestjs/common';
import { Public } from '../modules/auth/auth.decorators';
import { HealthReport, HealthService } from './health.service';

@Controller({ path: 'health', version: '1' })
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  @Public()
  check(): Promise<HealthReport> {
    return this.healthService.check();
  }
}
