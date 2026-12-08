import { IsOptional } from 'class-validator';

export class SettleInvestorDto {
  /** Settlement date; today when left empty. */
  @IsOptional()
  date?: string;
}
