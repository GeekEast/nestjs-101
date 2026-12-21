import { Body, Controller, Delete, HttpCode, Post, Req, Res, Inject } from '@nestjs/common';
import { SETTINGS, Settings } from '../settings';
import { ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';
import { Request, Response } from 'express';
import { Public, Identity, Site } from './access';
import type { Clinic } from '@careflow/contracts';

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
  @Post('session')
  @Public()
  async session(
    @Site() clinic: Clinic,
    @Body() body: Credentials,
    @Res({ passthrough: true }) res: Response,
  ) {
    const actor = await this.identity.login(clinic, body.handle, body.password);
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
