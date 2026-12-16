import { normProfile } from '@/lib/server/rowNormalize';
import { NextRequest, NextResponse } from 'next/server';
import { jsPDF } from 'jspdf';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

function fmtINR(n: number): string {
  return `Rs. ${Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();
    if (authErr || !user) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('id, role, status')
      .eq('id', user.id)
      .maybeSingle();
    if (!profile || (profile.status && profile.status !== 'ACTIVE')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const admin = createAdminClient();
    const { data: run, error: runErr } = await admin
      .from('payroll_runs')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (runErr || !run) {
      return NextResponse.json({ error: 'Payslip not found' }, { status: 404 });
    }

    const isAdmin = profile.role === 'ADMIN';
    if (!isAdmin && run.driver_id !== user.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (!isAdmin && run.status === 'draft') {
      return NextResponse.json({ error: 'Payslip not approved yet' }, { status: 403 });
    }

    const [{ data: lines }, { data: drvRaw }] = await Promise.all([
      admin
        .from('payroll_lines')
        .select('*')
        .eq('payroll_run_id', run.id)
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true }),
      admin
        .from('profiles')
        .select('*')
        .eq('id', run.driver_id)
        .maybeSingle(),
    ]);

    const drv: any = drvRaw ? normProfile(drvRaw as any) : null;

    const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    let y = 48;

    // Header band
    doc.setFillColor(15, 23, 42);
    doc.rect(36, y - 16, pageW - 72, 64, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.text('FLEETPRO PAYSLIP', 52, y + 10);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text(`Pay Period: ${run.month}  |  Status: ${String(run.status).toUpperCase()}`, 52, y + 28);
    y += 72;

    // Driver info box
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(`Driver: ${drv?.full_name || 'Driver'} (@${drv?.username || '-'})`, 40, y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Phone: ${drv?.phone || '-'}   |   Worked Days: ${run.days_worked}   |   Paid Leaves: ${run.paid_leave_days || 0}   |   LOP Days: ${run.lop_days || 0}`,
      40,
      y + 16
    );
    y += 38;

    // Divider
    doc.setDrawColor(226, 232, 240);
    doc.line(40, y, pageW - 40, y);
    y += 18;

    const renderSection = (title: string, items: any[], isDeduction: boolean) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(15, 23, 42);
      doc.text(title, 40, y);
      y += 14;

      if (items.length === 0) {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(9);
        doc.setTextColor(100, 116, 139);
        doc.text('None', 44, y);
        y += 16;
        return;
      }

      for (const item of items) {
        if (y > 760) {
          doc.addPage();
          y = 48;
        }
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.5);
        doc.setTextColor(15, 23, 42);
        doc.text(String(item.label || ''), 44, y);

        doc.setFont('courier', 'bold');
        doc.setTextColor(isDeduction ? 185 : 21, isDeduction ? 28 : 128, isDeduction ? 28 : 61);
        doc.text(
          `${isDeduction ? '-' : '+'}${fmtINR(Number(item.amount || 0))}`,
          pageW - 44,
          y,
          { align: 'right' }
        );
        y += 12;

        if (item.note || item.edit_reason) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8);
          doc.setTextColor(100, 116, 139);
          doc.text(
            `${item.note || ''}${item.edit_reason ? ` [Edit: ${item.edit_reason}]` : ''}`.trim(),
            48,
            y
          );
          y += 12;
        } else {
          y += 4;
        }
      }
      y += 8;
    };

    const earningLines = (lines || []).filter((l: any) => l.type === 'earning');
    const deductionLines = (lines || []).filter((l: any) => l.type === 'deduction');

    renderSection('EARNINGS', earningLines, false);
    renderSection('DEDUCTIONS', deductionLines, true);

    if (y > 700) {
      doc.addPage();
      y = 48;
    }

    // Net Summary Box
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.rect(40, y, pageW - 80, 68, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(71, 85, 105);
    doc.text('NET PAYABLE', 54, y + 22);
    doc.setFontSize(18);
    doc.setTextColor(15, 23, 42);
    doc.text(fmtINR(Number(run.net || 0)), 54, y + 46);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`Paid Amount: ${fmtINR(Number(run.paid_amount || 0))}`, pageW - 54, y + 24, {
      align: 'right',
    });
    const balDue = Math.max(0, Number(run.net || 0) - Number(run.paid_amount || 0));
    doc.text(`Balance Due: ${fmtINR(balDue)}`, pageW - 54, y + 44, { align: 'right' });
    y += 90;

    if (Array.isArray(run.payment_history) && run.payment_history.length > 0) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text('PAYMENT HISTORY', 40, y);
      y += 14;
      for (const p of run.payment_history) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(71, 85, 105);
        doc.text(
          `${p.date || '-'}  •  ${p.method || 'Bank'}  •  ${fmtINR(Number(p.amount || 0))}${
            p.reference_no ? `  (Ref: ${p.reference_no})` : ''
          }`,
          44,
          y
        );
        y += 13;
      }
    }

    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text('Generated by FleetPro Payroll • Asia/Kolkata (IST)', 40, 810);

    const pdfArrayBuffer = doc.output('arraybuffer');
    const filename = `FleetPro-Payslip-${drv?.username || 'driver'}-${run.month}.pdf`;

    return new NextResponse(pdfArrayBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${filename}"`,
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to generate payslip PDF' },
      { status: 500 }
    );
  }
}
