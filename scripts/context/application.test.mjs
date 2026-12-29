import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const classes = globSync('apps/api/src/**/*.ts').flatMap((path) => {
  const source = ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  return source.statements.filter(ts.isClassDeclaration);
});
const controllers = new Map(
  classes
    .filter((node) =>
      ts.getDecorators(node)?.some((d) => d.expression.getText().startsWith('Controller(')),
    )
    .map((node) => [node.name.text, node]),
);
function method(controller, name) {
  const member = controllers
    .get(controller)
    ?.members.find((node) => ts.isMethodDeclaration(node) && node.name.getText() === name);
  assert.ok(member, controller + '.' + name);
  return member.body.getText();
}

test('care controllers never own persistence or call the appointment adapter directly', () => {
  for (const [name, node] of controllers) {
    if (
      !/^(?:Appointments|Availability|Consultations|Room|Intake|Templates|Video|Support|Billing|Checkout|Notification|Record|VisitHistory)Controller$|^CloudWaiting$/.test(
        name,
      )
    )
      continue;
    assert.doesNotMatch(
      node.getText(),
      /\b(?:DataSource|EntityManager|Appointments)\b|\.transaction\(/,
      name,
    );
  }
});

test('both portals send the same scheduling, attendance and refund intents', () => {
  for (const [name, intent] of [
    ['book', 'BookAppointment'],
    ['move', 'RescheduleAppointment'],
    ['cancel', 'CancelAppointment'],
    ['arrive', 'CheckInVisit'],
    ['refund', 'RefundInvoice'],
  ]) {
    const peer =
      name === 'arrive'
        ? 'RoomController'
        : name === 'refund'
          ? 'BillingController'
          : 'AppointmentsController';
    const expression = 'new ' + intent + '(';
    assert.ok(method('SupportController', name).includes(expression), intent);
    assert.ok(method(peer, name === 'arrive' ? 'checkIn' : name).includes(expression), intent);
  }
  assert.match(
    method('SupportController', 'patients'),
    /queries\.execute\(new SearchDeskPatients/,
  );
  assert.match(
    method('ConsultationsController', 'chart'),
    /queries\.execute\(new GetConsultationChart/,
  );
});
