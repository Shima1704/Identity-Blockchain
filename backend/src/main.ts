import { NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/http-exception.filter';
import { checkEnvironment } from './config/check-env';

async function bootstrap() {
  checkEnvironment();
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);
  const logger = new Logger('Bootstrap');

  // Uploaded CCCD images and card photos are never served statically: only through
  // authenticated endpoints that check ownership.
  app.setGlobalPrefix('api');
  // Behind a hosting proxy the socket address is the proxy's: trust the given number of hops.
  const hops = config.get<number>('trustProxy') ?? 0;
  if (hops > 0) app.getHttpAdapter().getInstance().set('trust proxy', hops);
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
