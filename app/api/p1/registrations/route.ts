import { isIP } from "node:net";
import { NextResponse } from "next/server";
import { getServiceSupabaseClient } from "@/lib/p1Supabase";
import { verifyRegistrationTurnstile } from "@/lib/registrationTurnstile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const submissionWindowMs = 10 * 60 * 1000;
const submissionsPerWindow = 10;
const maxTrackedAddresses = 10_000;
const submissionCounts = new Map<string, number>();
let submissionWindowEndsAt = 0;

function checkSubmissionLimit(request: Request) {
  const now = Date.now();
  if (now >= submissionWindowEndsAt) {
    submissionCounts.clear();
    submissionWindowEndsAt = now + submissionWindowMs;
  }

  // Vercel sets this header at its edge. Other hosts share a fallback bucket.
  const forwardedAddress = process.env.VERCEL === "1"
    ? request.headers.get("x-vercel-forwarded-for")?.trim() ?? ""
    : "";
  const address = isIP(forwardedAddress) ? forwardedAddress : "unknown";
  const count = submissionCounts.get(address) ?? 0;
  if (count >= submissionsPerWindow || (count === 0 && submissionCounts.size >= maxTrackedAddresses)) {
    return Math.ceil((submissionWindowEndsAt - now) / 1000);
  }

  submissionCounts.set(address, count + 1);
  return 0;
}

type RegistrationPayload = Record<string, unknown>;

const requiredFields = [
  "fullName",
  "cpf",
  "birthDate",
  "whatsapp",
  "email",
  "city",
  "age",
  "weight",
  "availability",
  "emergencyContactName",
  "emergencyContactPhone",
];

export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: "Envie uma inscricao em JSON valido." }, { status: 400 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ message: "Envie um objeto de inscrição válido." }, { status: 400 });
  }
  const payload = body as RegistrationPayload;
  const validationError = validateRegistrationPayload(payload);
  if (validationError) {
    return NextResponse.json({ message: validationError }, { status: 400 });
  }

  const retryAfter = checkSubmissionLimit(request);
  if (retryAfter) {
    return NextResponse.json({ message: "Muitas tentativas de inscrição. Aguarde alguns minutos e tente novamente." }, {
      status: 429,
      headers: { "Retry-After": String(retryAfter) },
    });
  }

  const verification = await verifyRegistrationTurnstile(text(payload.turnstileToken));
  if (verification === "invalid") {
    return NextResponse.json({ message: "Conclua uma nova verificação de segurança e tente novamente." }, { status: 400 });
  }

  try {
    const supabase = getServiceSupabaseClient();
    const { data: championship, error: championshipError } = await supabase
      .from("p1_championships")
      .select("id, whatsapp_number")
      .eq("slug", "legends-2026")
      .single();

    if (championshipError || !championship) {
      return NextResponse.json({ message: "Campeonato Legends 2026 nao encontrado." }, { status: 500 });
    }

    const { data: registration, error } = await supabase
      .from("p1_registrations")
      .insert({
        championship_id: championship.id,
        full_name: text(payload.fullName),
        cpf: text(payload.cpf),
        birth_date: text(payload.birthDate),
        whatsapp: text(payload.whatsapp),
        email: text(payload.email).toLowerCase(),
        city: text(payload.city),
        age: Number(payload.age),
        weight: Number(String(payload.weight).replace(",", ".")),
        experience: text(payload.experience),
        current_level: text(payload.currentLevel),
        availability: text(payload.availability),
        intended_heats: text(payload.intendedHeats),
        ranking_interest: text(payload.rankingInterest),
        preferred_race_windows: text(payload.preferredRaceWindows),
        equipment: text(payload.equipment),
        equipment_details: text(payload.equipmentDetails),
        emergency_contact_name: text(payload.emergencyContactName),
        emergency_contact_phone: text(payload.emergencyContactPhone),
        medical_restrictions: text(payload.medicalRestrictions),
        allergies: text(payload.allergies),
        medications: text(payload.medications),
        goals: text(payload.goals),
        notes: text(payload.notes),
        accepted_contact: Boolean(payload.acceptedContact),
        accepted_rules: Boolean(payload.acceptedRules),
        accepted_responsibility: Boolean(payload.acceptedResponsibility),
        accepted_image: Boolean(payload.acceptedImage),
      })
      .select("id, protocol, status")
      .single();

    if (error || !registration) {
      return NextResponse.json({ message: "Nao foi possivel registrar a inscricao." }, { status: 500 });
    }

    const whatsappMessage = [
      "INSCRICAO LEGENDS KART SERIES",
      `Protocolo: ${registration.protocol}`,
      `Nome: ${text(payload.fullName)}`,
      `WhatsApp: ${text(payload.whatsapp)}`,
      "Status: inscricao recebida para analise da organizacao.",
    ].join("\n");

    return NextResponse.json({
      protocol: registration.protocol,
      status: registration.status,
      whatsappUrl: `https://wa.me/${championship.whatsapp_number}?text=${encodeURIComponent(whatsappMessage)}`,
    }, { status: 201 });
  } catch {
    return NextResponse.json({ message: "Não foi possível registrar a inscrição. Tente novamente em instantes." }, { status: 500 });
  }
}

function validateRegistrationPayload(payload: RegistrationPayload) {
  const missing = requiredFields.filter((field) => !text(payload[field]));
  if (missing.length > 0) {
    return `Preencha os campos obrigatorios: ${missing.join(", ")}.`;
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(payload.email))) {
    return "Informe um e-mail valido.";
  }

  const age = Number(payload.age);
  if (!Number.isFinite(age) || age < 8 || age > 90) {
    return "Informe uma idade valida.";
  }

  const weight = Number(String(payload.weight).replace(",", "."));
  if (!Number.isFinite(weight) || weight < 30 || weight > 180) {
    return "Informe um peso valido.";
  }

  if (payload.acceptedContact !== true || payload.acceptedRules !== true
    || payload.acceptedResponsibility !== true || payload.acceptedImage !== true) {
    return "Confirme todos os aceites obrigatorios.";
  }

  return "";
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}
