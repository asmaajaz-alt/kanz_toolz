import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../../auth/auth.decorators';
import { CreateDeliveryZoneAreaDto } from '../dto/delivery-zone.dto';
import { DeliveryZonesService } from '../services/delivery-zones.service';

@ApiTags('Admin / Delivery zones')
@ApiBearerAuth()
@Controller({ path: 'admin/delivery-zones', version: '1' })
@Roles('ADMIN')
export class DeliveryZonesController {
  constructor(private readonly deliveryZones: DeliveryZonesService) {}

  @Get()
  list() {
    return this.deliveryZones.list();
  }

  @Post(':zoneId/areas')
  addArea(
    @Param('zoneId', ParseUUIDPipe) zoneId: string,
    @Body() input: CreateDeliveryZoneAreaDto,
  ) {
    return this.deliveryZones.addArea(zoneId, input);
  }

  @Delete('areas/:areaId')
  removeArea(@Param('areaId', ParseUUIDPipe) areaId: string) {
    return this.deliveryZones.removeArea(areaId);
  }
}
