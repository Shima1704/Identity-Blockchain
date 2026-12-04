import { NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/http-exception.filter';
import { checkEnvironment } from './config/check-env';
import { uploadsDir } from './common/uploads';
import { clientIpFromProxy } from './common/client-ip';
import * as fs from 'fs';
import * as path from 'path';

async function bootstrap() {
  checkEnvironment();
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);
  const logger = new Logger('Bootstrap');

  // Ảnh CCCD và ảnh tải lên cần một thư mục ghi được (một volume gắn vào ở production).
  try {
    fs.mkdirSync(uploadsDir(), { recursive: true });
    const probe = path.join(uploadsDir(), '.write-test');
    fs.writeFileSync(probe, '');
    fs.unlinkSync(probe);
  } catch (err) {
    logger.error(`Upload directory ${uploadsDir()} is not writable (${(err as Error).message}). ` +
      'CCCD scans and photos will fail. On Railway add the variable RAILWAY_RUN_UID=0 (volumes are mounted as root).');
  }

  // Ảnh CCCD và ảnh thẻ tải lên không bao giờ được phục vụ dạng file tĩnh: chỉ qua
  // các endpoint có xác thực và kiểm tra quyền sở hữu.
  app.setGlobalPrefix('api');
  // Đứng sau proxy của máy chủ thì địa chỉ socket là của proxy: tin số lớp proxy đã cấu hình.
  const hops = config.get<number>('trustProxy') ?? 0;
  if (hops > 0) app.getHttpAdapter().getInstance().set('trust proxy', hops);
  // Request do proxy của frontend chuyển tiếp mang địa chỉ của người truy cập trong một header có ký.
  const proxySecret = process.env.PROXY_SHARED_SECRET ?? '';
  if (proxySecret.length >= 32) app.use(clientIpFromProxy(proxySecret));
  else if (proxySecret) logger.warn('PROXY_SHARED_SECRET is shorter than 32 characters and is ignored.');
  app.enableCors({ origin: config.get<string[]>('corsOrigins'), credentials: true });
  app.getHttpAdapter().getInstance().disable('x-powered-by');

  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalPipes(new ValidationPipe({
    whitelist:            true,
    forbidNonWhitelisted: true,
    transform:            true,
  }));

  const port = config.get<number>('port') ?? 3000;
  if (config.get<boolean>('swagger')) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('VNChain API')
      .setDescription('Hệ thống Định danh số Blockchain — API Documentation')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, swaggerConfig));
    logger.log(`Swagger docs → http://localhost:${port}/api/docs`);
  }

  await app.listen(port, '0.0.0.0');
  logger.log(`VNChain backend (${config.get('nodeEnv')}) → http://localhost:${port}/api`);
}

bootstrap();
