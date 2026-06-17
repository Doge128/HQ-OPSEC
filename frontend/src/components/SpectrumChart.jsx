import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";

export default function SpectrumChart({ data }) {
  return (
    <ResponsiveContainer width="100%" height={300}>
      <AreaChart data={data}>
        <CartesianGrid strokeDasharray="3 3" stroke="#1f2a30" />
        <XAxis
          dataKey="freq_mhz"
          tickFormatter={(v) => `${v.toFixed(1)}`}
          stroke="#6c7c84"
          label={{ value: "MHz", position: "insideBottomRight", fill: "#6c7c84" }}
        />
        <YAxis stroke="#6c7c84" label={{ value: "dB", angle: -90, position: "insideLeft", fill: "#6c7c84" }} />
        <Tooltip contentStyle={{ background: "#11161a", border: "1px solid #1f2a30", color: "#c9d6dc" }} />
        <Area type="monotone" dataKey="power_db" stroke="#39ff9d" fill="#1f8f5c" fillOpacity={0.4} isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  );
}
