"""Printable cohort timetable, using the same session groups as Excel."""
from io import BytesIO
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A3, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Flowable, KeepInFrame, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from .excel import cohort_blocks
from .solver import DAYS


class LunchLabel(Flowable):
    width, height = 20, 90

    def wrap(self, availWidth, availHeight):
        return 20, 90

    def draw(self):
        self.canv.translate(10, 45)
        self.canv.rotate(90)
        self.canv.setFillColor(colors.white)
        self.canv.setFont('Helvetica-Bold', 18)
        self.canv.drawCentredString(0, -6, 'LUNCH')


def build_cohort_pdf(results, rules, dataset, cohort):
    buffer = BytesIO()
    title = f'{cohort} weekly timetable'
    doc = SimpleDocTemplate(buffer, pagesize=landscape(A3), title=title,
                            leftMargin=22, rightMargin=22, topMargin=18, bottomMargin=18)
    width = doc.width - 12  # account for frame padding
    navy = colors.HexColor('#1F3864')
    heading = ParagraphStyle('heading', fontName='Helvetica-Bold', fontSize=22, leading=27, textColor=navy)
    cell = ParagraphStyle('cell', fontSize=14, leading=17, alignment=1)
    key = ParagraphStyle('key', fontSize=13, leading=16)
    hours = range(rules.operating_hours.start, rules.operating_hours.end)
    data = [['Day'] + [f'{h:02}:00' for h in hours]] + [[d] + [''] * len(hours) for d in DAYS]
    style = TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), navy), ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
        ('BACKGROUND', (0, 1), (0, -1), colors.HexColor('#EAF0F7')),
        ('FONT', (0, 0), (-1, -1), 'Helvetica-Bold', 14, 17),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'), ('ALIGN', (0, 0), (-1, -1), 'CENTER'),
        ('LEFTPADDING', (0, 0), (-1, -1), 3), ('RIGHTPADDING', (0, 0), (-1, -1), 3),
        ('GRID', (0, 0), (-1, -1), .4, colors.HexColor('#A2B0C2')),
    ])
    lunch = rules.lunch
    if lunch.enabled and lunch.start in hours:
        first = lunch.start - hours.start + 1
        last = min(lunch.end, hours.stop) - hours.start
        data[1][first] = LunchLabel()
        style.add('SPAN', (first, 1), (last, -1))
        style.add('BACKGROUND', (first, 1), (last, -1), colors.HexColor('#595959'))

    staff = set()
    for day, start, end, label, fill, people, _ in cohort_blocks(cohort, results, {}):
        staff.update(people)
        r = DAYS.index(day) + 1
        left, right = start - hours.start + 1, end - hours.start
        data[r][left] = Paragraph(escape(label).replace('\n', '<br/>'), cell)
        if right > left:
            style.add('SPAN', (left, r), (right, r))
        style.add('BACKGROUND', (left, r), (right, r), colors.HexColor('#' + fill))

    grid = Table(data, colWidths=[60] + [(width - 60) / len(hours)] * len(hours),
                 minRowHeights=[32] + [102] * len(DAYS), style=style)
    story = [Paragraph(escape(title), heading), Spacer(1, 8),
             KeepInFrame(width, doc.height - 60, [grid], mode='shrink')]
    if staff:
        names = {person.id: person.name for person in dataset.lecturers}
        entries = [Paragraph(f'<b>{escape(code)}</b> &nbsp; {escape(names[code])}', key) for code in sorted(staff)]
        entries.extend([''] * (-len(entries) % 3))
        story.extend([Spacer(1, 12), Paragraph('<b>Teaching staff</b> &nbsp; Co: co-lecturer &nbsp; TA: teaching assistant', key),
                      Table([entries[i:i + 3] for i in range(0, len(entries), 3)], colWidths=[width / 3] * 3)])
    doc.build(story)
    return buffer.getvalue()
