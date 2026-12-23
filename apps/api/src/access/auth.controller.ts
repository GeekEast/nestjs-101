import {
  Body,
  Controller,
  Delete,
  Get,
  UnauthorizedException,
  HttpCode,
  Post,
  Req,
  Res,
  Inject,
} from '@nestjs/common';
import { SETTINGS, Settings } from '../settings';
import {
  ApiProperty,
  ApiTags,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiCookieAuth,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';
import { Request, Response } from 'express';
import { Public, Identity, Site, checkPortalRole, type SessionRequest } from './access';
import type { Clinic } from '@careflow/contracts';

class IdentityView {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: ['north', 'south'] }) clinic!: 'north' | 'south';
  @ApiProperty({ enum: ['patient', 'practitioner', 'receptionist', 'admin'] }) role!: string;
}
class LoginView extends IdentityView {
  @ApiProperty({ type: [String] }) claims!: string[];
}
class SessionView extends IdentityView {
  @ApiProperty() name!: string;
  @ApiProperty() handle!: string;
  @ApiProperty({ type: String, format: 'date-time' }) expiresAt!: Date;
}

class Credentials {
  @ApiProperty({ example: 'doctor' }) @IsString() @Length(1, 64) handle!: string;
  @ApiProperty({ format: 'password' }) @IsString() @Length(1, 128) password!: string;
}

@ApiTags('Identity')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly identity: Identity,
    @Inject(SETTINGS) private readonly config: Settings,
  ) {}
  @Post('token')
  @Public()
  async token(@Site() clinic: Clinic, @Body() body: Credentials) {
    const actor = await this.identity.login(clinic, body.handle, body.password);
    return { token: this.identity.token(actor), actor };
  }
  @Get('session')
  @ApiCookieAuth('cookie')
  @ApiOkResponse({ type: SessionView })
  @ApiUnauthorizedResponse({ description: 'An active browser session is required.' })
  current(@Req() req: SessionRequest) {
    // A valid bearer token alone does not establish a browser session.
    if (!req.currentSession) throw new UnauthorizedException();
    return req.currentSession;
  }

  @Post('session')
  @ApiCreatedResponse({ type: LoginView })
  @Public()
  async session(
    @Site() clinic: Clinic,
    @Body() body: Credentials,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const actor = await this.identity.login(clinic, body.handle, body.password);
    checkPortalRole(req, actor);
    res.cookie('sid', await this.identity.session(actor), {
      secure: this.config.lab === 'cloud',
      httpOnly: true,
      sameSite: 'strict',
      maxAge: 900000,
    });
    return actor;
  }
  @Delete('session')
  @Public()
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.identity.logout(req);
    res.clearCookie('sid', { secure: this.config.lab === 'cloud' });
  }
}
