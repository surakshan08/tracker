using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using Newtonsoft.Json;
using SCSSdkClient;
using SCSSdkClient.Object;

namespace TelemetryBridge {
    class Program {
        static SCSSdkTelemetry telemetry;
        static byte[] latestBytes = Encoding.UTF8.GetBytes("{\"connected\":false}");
        static readonly object lockObj = new object();
        static volatile bool running = true;
        static int parentPid = -1;

        static void Main(string[] args) {
            Console.WriteLine("[TrackerBridge] Initializing SCS SDK Telemetry Bridge (ETS2/ATS 1.62+ compatible)...");

            // Parse optional --parent-pid <pid> so the bridge exits automatically if Tracker closes unexpectedly
            if (args != null) {
                for (int i = 0; i < args.Length - 1; i++) {
                    if (args[i] == "--parent-pid") {
                        int parsed;
                        if (int.TryParse(args[i + 1], out parsed) && parsed > 0) {
                            parentPid = parsed;
                        }
                    }
                }
            }

            try {
                telemetry = new SCSSdkTelemetry(100);
                telemetry.Data += Telemetry_Data;
                Console.WriteLine("[TrackerBridge] Connected to Local\\SCSTelemetry MMF!");
            } catch (Exception ex) {
                Console.WriteLine("[TrackerBridge] Telemetry init: " + ex.Message);
            }

            int port = 3737;
            TcpListener listener = null;
            try {
                listener = new TcpListener(IPAddress.Loopback, port);
                listener.Start();
                Console.WriteLine("[TrackerBridge] TCP HTTP Server running on 127.0.0.1:" + port);
                TcpListener activeListener = listener;
                ThreadPool.QueueUserWorkItem(state => AcceptLoop(activeListener));
            } catch (Exception ex) {
                Console.WriteLine("[TrackerBridge] Server start error (port " + port + "): " + ex.Message);
                Cleanup(listener);
                Environment.Exit(1);
                return;
            }

            while (running) {
                if (parentPid > 0 && !IsProcessAlive(parentPid)) {
                    Console.WriteLine("[TrackerBridge] Parent process exited. Shutting down bridge...");
                    running = false;
                    break;
                }
                Thread.Sleep(1000);
            }

            Cleanup(listener);
        }

        private static bool IsProcessAlive(int pid) {
            try {
                using (Process proc = Process.GetProcessById(pid)) {
                    return !proc.HasExited;
                }
            } catch {
                return false;
            }
        }

        private static void Cleanup(TcpListener listener) {
            running = false;
            try {
                if (listener != null) listener.Stop();
            } catch { }
            try {
                if (telemetry != null) {
                    telemetry.Data -= Telemetry_Data;
                    telemetry.Dispose();
                    telemetry = null;
                }
            } catch { }
        }

        private static double SafeRound(double value, int digits) {
            if (double.IsNaN(value) || double.IsInfinity(value)) return 0.0;
            return Math.Round(value, digits);
        }

        private static string FormatVersion(SCSTelemetry.Version ver) {
            if (ver == null) return "";
            if (ver.Major == 0 && ver.Minor == 0) return "";
            return ver.Major.ToString() + "." + ver.Minor.ToString();
        }

        private static void Telemetry_Data(SCSTelemetry data, bool newImage) {
            if (data == null) return;
            try {
                bool sdkActive = data.SdkActive;
                bool paused = data.Paused;
                string game = data.Game.ToString();
                string gameVersion = FormatVersion(data.GameVersion);
                string telemetryVersion = FormatVersion(data.TelemetryVersion);

                float capFuel = 0f;
                float fuelAmt = 0f;
                float fuelRange = 0f;
                float speedKph = 0f;
                float speedMph = 0f;
                float speedLimitKph = 0f;
                float speedLimitMph = 0f;
                int gear = 0;
                float rpm = 0f;
                bool engineOn = false;
                bool electricOn = false;
                float cruiseKph = 0f;
                float cruiseMph = 0f;
                float truckDmg = 0f;
                float cargoDmg = 0f;
                float trailerDmg = 0f;
                bool trailerAttached = false;
                string brand = "";
                string model = "";
                string licensePlate = "";
                float odometer = 0f;
                float waterTemp = 0f;
                float batteryVoltage = 0f;

                if (sdkActive && data.TruckValues != null) {
                    if (data.TruckValues.ConstantsValues != null) {
                        var c = data.TruckValues.ConstantsValues;
                        brand = !string.IsNullOrEmpty(c.Brand) ? c.Brand : (c.BrandId ?? "");
                        model = !string.IsNullOrEmpty(c.Name) ? c.Name : (c.Id ?? "");
                        licensePlate = c.LicensePlate ?? "";
                        if (c.CapacityValues != null) {
                            capFuel = c.CapacityValues.Fuel;
                        }
                    }
                    if (data.TruckValues.CurrentValues != null) {
                        var cur = data.TruckValues.CurrentValues;
                        engineOn = cur.EngineEnabled;
                        electricOn = cur.ElectricEnabled;

                        if (cur.DashboardValues != null) {
                            var db = cur.DashboardValues;
                            if (db.Speed != null) {
                                speedKph = db.Speed.Kph;
                                speedMph = db.Speed.Mph;
                            }
                            gear = db.GearDashboards;
                            rpm = engineOn ? Math.Max(0f, db.RPM) : 0f;
                            if (engineOn && db.CruiseControl && db.CruiseControlSpeed != null) {
                                cruiseKph = db.CruiseControlSpeed.Kph;
                                cruiseMph = db.CruiseControlSpeed.Mph;
                            }
                            if (db.FuelValue != null) {
                                fuelAmt = db.FuelValue.Amount;
                                fuelRange = db.FuelValue.Range;
                            }
                            odometer = db.Odometer;
                            waterTemp = db.WaterTemperature;
                            batteryVoltage = db.BatteryVoltage;
                        }
                        if (cur.DamageValues != null) {
                            var dmg = cur.DamageValues;
                            truckDmg = (dmg.Engine + dmg.Transmission + dmg.Cabin + dmg.Chassis + dmg.WheelsAvg) / 5.0f * 100f;
                        }
                    }
                }

                float navDistKm = 0f;
                float navTimeSec = 0f;
                if (sdkActive && data.NavigationValues != null) {
                    if (data.NavigationValues.SpeedLimit != null) {
                        speedLimitKph = data.NavigationValues.SpeedLimit.Kph;
                        speedLimitMph = data.NavigationValues.SpeedLimit.Mph;
                    }
                    navDistKm = (float)Math.Round(Math.Max(0f, data.NavigationValues.NavigationDistance) / 1000.0);
                    navTimeSec = Math.Max(0f, data.NavigationValues.NavigationTime);
                }

                if (sdkActive && data.TrailerValues != null && data.TrailerValues.Length > 0) {
                    for (int i = 0; i < data.TrailerValues.Length; i++) {
                        var tr = data.TrailerValues[i];
                        if (tr == null) continue;
                        if (tr.Attached) {
                            trailerAttached = true;
                        }
                        if (tr.DamageValues != null && (tr.Attached || i == 0)) {
                            float trCargo = tr.DamageValues.Cargo * 100f;
                            float trChassis = tr.DamageValues.Chassis * 100f;
                            float trBody = tr.DamageValues.Body * 100f;
                            if (trCargo > cargoDmg) cargoDmg = trCargo;
                            float maxTr = Math.Max(trChassis, trBody);
                            if (maxTr > trailerDmg) trailerDmg = maxTr;
                        }
                    }
                }

                float fuelPct = 0f;
                if (sdkActive) {
                    if (capFuel > 0f) {
                        fuelPct = Math.Min(100f, Math.Max(0f, (fuelAmt / capFuel) * 100f));
                    } else if (fuelRange > 0f) {
                        fuelPct = Math.Min(100f, Math.Max(0f, (fuelRange / 1400f) * 100f));
                    } else {
                        fuelPct = 75f;
                    }
                }

                bool hasJob = false;
                bool onJob = false;
                string originCity = "";
                string originCompany = "";
                string destCity = "";
                string destCompany = "";
                string cargo = "";
                string jobMarket = "";
                bool specialJob = false;
                float mass = 0f;
                float plannedDist = 0f;
                float distRemaining = navDistKm;
                long income = 0;
                bool cargoLoaded = false;
                bool jobFinished = false;
                bool jobDelivered = false;
                bool jobCancelled = false;

                if (sdkActive && data.SpecialEventsValues != null) {
                    onJob = data.SpecialEventsValues.OnJob;
                    jobFinished = data.SpecialEventsValues.JobFinished;
                    jobDelivered = data.SpecialEventsValues.JobDelivered;
                    jobCancelled = data.SpecialEventsValues.JobCancelled;
                }

                if (sdkActive && data.JobValues != null) {
                    cargoLoaded = data.JobValues.CargoLoaded;
                    specialJob = data.JobValues.SpecialJob;
                    jobMarket = data.JobValues.Market.ToString();
                    originCity = data.JobValues.CitySource ?? "";
                    originCompany = data.JobValues.CompanySource ?? "";
                    destCity = data.JobValues.CityDestination ?? "";
                    destCompany = data.JobValues.CompanyDestination ?? "";
                    if (data.JobValues.CargoValues != null) {
                        cargo = data.JobValues.CargoValues.Name ?? "";
                        mass = (float)Math.Round(data.JobValues.CargoValues.Mass / 1000.0, 1);
                        float jobCargoDmg = data.JobValues.CargoValues.CargoDamage * 100f;
                        if (jobCargoDmg > cargoDmg) {
                            cargoDmg = jobCargoDmg;
                        }
                    }
                    plannedDist = data.JobValues.PlannedDistanceKm;
                    income = (long)data.JobValues.Income;

                    bool hasJobFields =
                        (!string.IsNullOrEmpty(destCity) && destCity.Trim().Length > 0) ||
                        (!string.IsNullOrEmpty(originCity) && originCity.Trim().Length > 0) ||
                        (!string.IsNullOrEmpty(cargo) && cargo.Trim().Length > 0) ||
                        cargoLoaded ||
                        (plannedDist > 0 && income > 0);

                    if (jobDelivered || jobCancelled) {
                        hasJob = false;
                    } else {
                        hasJob = onJob || hasJobFields;
                    }
                }

                if (hasJob && plannedDist <= 0 && distRemaining > 0) {
                    plannedDist = distRemaining;
                }

                // Fallback to trailer damage only when cargo damage isn't reported directly
                if (cargoDmg <= 0f && trailerAttached && trailerDmg > 0f && hasJob) {
                    cargoDmg = trailerDmg;
                }

                var payload = new {
                    connected = sdkActive,
                    paused = paused,
                    game = game,
                    gameVersion = gameVersion,
                    telemetryVersion = telemetryVersion,
                    dllVersion = data.DllVersion,
                    engineOn = engineOn,
                    electricOn = electricOn,
                    speed = SafeRound(speedKph, 1),
                    speedMph = SafeRound(speedMph, 1),
                    speedLimit = SafeRound(speedLimitKph, 1),
                    speedLimitMph = SafeRound(speedLimitMph, 1),
                    gear = gear,
                    rpm = SafeRound(rpm, 0),
                    cruiseControl = SafeRound(cruiseKph, 0),
                    cruiseControlMph = SafeRound(cruiseMph, 0),
                    fuelPct = SafeRound(fuelPct, 1),
                    fuelAmount = SafeRound(fuelAmt, 1),
                    fuelCapacity = SafeRound(capFuel, 1),
                    fuelRange = SafeRound(fuelRange, 0),
                    waterTemp = SafeRound(waterTemp, 1),
                    batteryVoltage = SafeRound(batteryVoltage, 1),
                    truckDamage = SafeRound(Math.Min(100f, Math.Max(0f, truckDmg)), 1),
                    cargoDamage = SafeRound(Math.Min(100f, Math.Max(0f, cargoDmg)), 1),
                    trailerAttached = trailerAttached,
                    navigationTime = SafeRound(navTimeSec, 0),
                    hasJob = hasJob,
                    onJob = onJob,
                    jobFinished = jobFinished,
                    jobDelivered = jobDelivered,
                    jobCancelled = jobCancelled,
                    job = new {
                        originCity = originCity,
                        originCompany = originCompany,
                        destCity = destCity,
                        destCompany = destCompany,
                        cargo = cargo,
                        mass = mass,
                        cargoLoaded = cargoLoaded,
                        specialJob = specialJob,
                        market = jobMarket,
                        plannedDistance = SafeRound(plannedDist, 0),
                        distanceRemaining = SafeRound(distRemaining, 0),
                        income = income
                    },
                    truck = new {
                        brand = brand,
                        model = model,
                        licensePlate = licensePlate,
                        odometer = SafeRound(odometer, 1)
                    }
                };

                string json = JsonConvert.SerializeObject(payload);
                byte[] bytes = Encoding.UTF8.GetBytes(json);
                lock (lockObj) {
                    latestBytes = bytes;
                }
            } catch { }
        }

        private static void AcceptLoop(TcpListener listener) {
            while (running) {
                try {
                    TcpClient client = listener.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(c => HandleClient((TcpClient)c), client);
                } catch {
                    if (!running) break;
                }
            }
        }

        private static void HandleClient(TcpClient client) {
            using (client) {
                try {
                    client.ReceiveTimeout = 2000;
                    client.SendTimeout = 2000;
                    using (NetworkStream stream = client.GetStream()) {
                        byte[] buffer = new byte[1024];
                        int bytesRead = stream.Read(buffer, 0, buffer.Length);
                        string reqHead = bytesRead > 0 ? Encoding.ASCII.GetString(buffer, 0, Math.Min(bytesRead, 16)) : "";

                        if (reqHead.StartsWith("OPTIONS ")) {
                            string optHeader = "HTTP/1.1 204 No Content\r\n" +
                                               "Access-Control-Allow-Origin: *\r\n" +
                                               "Access-Control-Allow-Methods: GET, OPTIONS\r\n" +
                                               "Access-Control-Allow-Headers: *\r\n" +
                                               "Connection: close\r\n\r\n";
                            byte[] optBytes = Encoding.ASCII.GetBytes(optHeader);
                            stream.Write(optBytes, 0, optBytes.Length);
                            stream.Flush();
                            return;
                        }

                        byte[] content;
                        lock (lockObj) {
                            content = latestBytes;
                        }

                        string header = "HTTP/1.1 200 OK\r\n" +
                                        "Content-Type: application/json; charset=utf-8\r\n" +
                                        "Cache-Control: no-store, no-cache\r\n" +
                                        "Access-Control-Allow-Origin: *\r\n" +
                                        "Access-Control-Allow-Methods: GET, OPTIONS\r\n" +
                                        "Access-Control-Allow-Headers: *\r\n" +
                                        "Connection: close\r\n" +
                                        "Content-Length: " + content.Length + "\r\n\r\n";

                        byte[] headerBytes = Encoding.ASCII.GetBytes(header);
                        stream.Write(headerBytes, 0, headerBytes.Length);
                        stream.Write(content, 0, content.Length);
                        stream.Flush();
                    }
                } catch { }
            }
        }
    }
}
