import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { EvvController } from './evv.controller';
import { EvvService } from './evv.service';
import { LiveMonitorGateway } from './live-monitor.gateway';
import { LiveMonitorService } from './live-monitor.service';

@Module({
  imports: [
    // The gateway verifies access tokens on the socket handshake itself.
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('jwt.accessSecret'),
      }),
    }),
  ],
  controllers: [EvvController],
  providers: [EvvService, LiveMonitorService, LiveMonitorGateway],
  exports: [EvvService, LiveMonitorGateway],
})
export class EvvModule {}
