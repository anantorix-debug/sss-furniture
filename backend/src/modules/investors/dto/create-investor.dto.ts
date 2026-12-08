import { IsEmail, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateInvestorDto {
  /** INVESTOR = a person lending at a monthly rate; BANK = bank finance repaid by EMI. */
  @IsIn(['INVESTOR', 'BANK'])
  @IsOptional()
  kind?: 'INVESTOR' | 'BANK';

  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsOptional()
  phone?: string;

  @IsEmail()
  @IsOptional()
  email?: string;

  @IsString()
  @IsOptional()
  address?: string;

  @IsString()
  @IsOptional()
  panNumber?: string;

  @IsString()
  @IsOptional()
  bankDetails?: string;

  /** INVESTOR: interest % per month. */
  @IsNumber()
  @Min(0)
  @Max(100)
  @IsOptional()
  @Type(() => Number)
  monthlyRate?: number | null;

  /** BANK: interest % per year. */
  @IsNumber()
  @Min(0)
  @Max(100)
  @IsOptional()
  @Type(() => Number)
  annualRate?: number | null;

  /** BANK: number of EMIs. */
  @IsInt()
  @Min(1)
  @Max(600)
  @IsOptional()
  @Type(() => Number)
  tenureMonths?: number | null;

  /** BANK: EMI amount. Worked out from amount, rate and months when left empty. */
  @IsNumber()
  @Min(0.01)
  @IsOptional()
  @Type(() => Number)
  emiAmount?: number | null;

  /** BANK: date of the first EMI. */
  @IsOptional()
  emiStartDate?: string | null;

  @IsOptional()
  joinedDate?: string | Date;

  @IsString()
  @IsOptional()
  notes?: string;

  /** Principal received on the joining date (recorded as the first "money received" entry). */
  @IsNumber()
  @Min(0.01)
  @IsOptional()
  @Type(() => Number)
  initialInvestment?: number;

  @IsString()
  @IsOptional()
  initialPaymentMode?: string;

  @IsString()
  @IsOptional()
  initialReference?: string;
}
