import {
  ExceptionFilter, Catch, ArgumentsHost,
  HttpException, HttpStatus, Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx      = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request  = ctx.getRequest<Request>();

    const status  = exception instanceof HttpException
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;

    let message: string | object;
    if (exception instanceof HttpException) {
      const resp = exception.getResponse();
      // Flatten: nếu resp là object có message thì lấy message trực tiếp
      if (typeof resp === 'string') {
        message = resp;
      } else if (typeof resp === 'object' && resp !== null) {
        const r = resp as any;
        message = r.message ?? resp;
      } else {
        message = resp;
      }
    } else {
      message = 'Internal server error';
    }

    // Lỗi phía client (sai mật khẩu, dữ liệu không hợp lệ, giới hạn tốc độ…) là bình thường: một dòng, không có stack.
    // Chỉ lỗi phía máy chủ mới in stack trace.
    const path = request.originalUrl.split('?')[0];
    if (status >= 500) {
      this.logger.error(`${request.method} ${path} → ${status}`, exception instanceof Error ? exception.stack : String(exception));
    } else {
      this.logger.warn(`${request.method} ${path} → ${status} ${typeof message === 'string' ? message : JSON.stringify(message)}`);
    }

    response.status(status).json({
      statusCode: status,
      message,
      timestamp: new Date().toISOString(),
      path: request.originalUrl.split("?")[0],
    });
  }
}
